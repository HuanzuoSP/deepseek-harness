/**
 * Generic private object namespace materialization plus the provider seam the
 * sandbox exposes to plugins. The core owns every native allocation; a
 * provider only describes policy (capability SID text, SDDL, child
 * environment), so a provider module needs no FFI and no native libraries.
 *
 * Ownership: `createPrivateNamespace()` allocates the SID, boundary
 * descriptor, security descriptor, namespace handle, and the inheritable
 * duplicate; `PrivateNamespace.destroy()` releases all of them exactly once.
 * The core never closes a provider-owned resource because providers own none.
 * @module @deepseek-ai/dsh-sandbox-windows-acl/private-namespace
 */

import { randomUUID } from 'node:crypto'

import { allocBytes, allocPtrSlot, allocUint32, decodePtr, decodePtrAt, decodeUint8At, decodeUint32, decodeUint32At, encodeBytes, encodePtr, freeAllocation, isInvalidHandle, isNullPtr, ptrAddress, throwLastError } from './ffi.ts'
import type { NativePtr, Win32Bindings } from './ffi.ts'
import * as abi from './win32-abi.ts'

/** Policy description a provider returns for one confined process tree. */
export interface PrivateNamespaceSpec {
  /** SID text granted full access to the namespace root and added to the restricting list. */
  capabilitySid: string
  /** SDDL for the namespace object; it must grant `capabilitySid`. */
  sddl: string
  /**
   * Environment entries set in the parent and restored after spawn. The
   * literal `{handle}` expands to the inheritable namespace handle, which
   * exists only after the namespace is created.
   */
  environment: readonly (readonly [name: string, value: string])[]
}

/** Inputs the core supplies to a provider's `describe()`. */
export interface PrivateNamespaceDescriptionInput {
  /** Current logon SID, already a native SID pointer, for boundary scoping. */
  logonSid: NativePtr
  /** Token user SID text, e.g. `S-1-5-21-…-RID`. */
  userSidText: string
}

/** Supplies the private namespace policy for one sandbox instance. */
export interface PrivateNamespaceProvider {
  /** Contract version; supported value is 1, and the core rejects anything else. */
  readonly contractVersion: number
  /**
   * Describe the namespace. Throwing aborts `init()` (fail closed: the child
   * is never spawned without the namespace it was promised).
   * @param input - logon SID and token user SID text.
   * @returns the capability SID, SDDL, and child environment.
   */
  describe(input: PrivateNamespaceDescriptionInput): PrivateNamespaceSpec
}

/** A materialized private namespace owned by one confined process tree. */
export class PrivateNamespace {
  /** Capability SID granted on the namespace root; added to the restricting list. */
  readonly sid: NativePtr
  /** Handles the confined child inherits. */
  readonly handles: readonly NativePtr[]
  /** Environment entries with `{handle}` already expanded. */
  readonly environment: readonly (readonly [name: string, value: string])[]
  private readonly release: (api: Win32Bindings) => void

  constructor(
    sid: NativePtr,
    handles: readonly NativePtr[],
    environment: readonly (readonly [name: string, value: string])[],
    release: (api: Win32Bindings) => void,
  ) {
    this.sid = sid
    this.handles = handles
    this.environment = environment
    this.release = release
  }

  /**
   * Release every native allocation. Call once, after the child exited.
   * @param api - the Win32 binding table.
   */
  destroy(api: Win32Bindings): void {
    this.release(api)
  }
}

/**
 * Create a private namespace from a provider's description.
 * @param api - the Win32 binding table.
 * @param token - the caller's (unrestricted) process token, read for its user SID.
 * @param logonSid - the current logon SID, used to scope the boundary descriptor.
 * @param provider - the policy provider.
 * @returns the namespace capability, handle, and expanded child environment.
 */
export function createPrivateNamespace(
  api: Win32Bindings,
  token: NativePtr,
  logonSid: NativePtr,
  provider: PrivateNamespaceProvider,
): PrivateNamespace {
  if (provider.contractVersion !== 1) {
    throw new Error(`unsupported private namespace provider contract version: ${String(provider.contractVersion)}`)
  }
  const spec = provider.describe({ logonSid, userSidText: tokenUserSidText(api, token) })
  const sidSlot = allocPtrSlot()
  const boundarySlot = allocPtrSlot()
  let capabilitySid: NativePtr | undefined
  let boundary: NativePtr | undefined
  let descriptor: NativePtr | undefined
  let namespace: NativePtr | undefined
  let inherited: NativePtr | undefined
  try {
    if (api.convertStringSidToSidW(spec.capabilitySid, sidSlot) === 0) {
      throwLastError(api, 'ConvertStringSidToSidW', 'private namespace capability SID')
    }
    capabilitySid = decodePtr(sidSlot) ?? undefined
    if (capabilitySid === undefined) throwLastError(api, 'ConvertStringSidToSidW', 'null capability SID')

    boundary = api.createBoundaryDescriptorW(`dsh-private-namespace-${randomUUID()}`, 0)
    if (isNullPtr(boundary)) throwLastError(api, 'CreateBoundaryDescriptorW', 'private namespace')
    encodePtr(boundarySlot, boundary)
    if (api.addSidToBoundaryDescriptor(boundarySlot, logonSid) === 0) {
      throwLastError(api, 'AddSIDToBoundaryDescriptor', 'logon SID')
    }
    boundary = decodePtr(boundarySlot) ?? undefined
    if (boundary === undefined) throwLastError(api, 'AddSIDToBoundaryDescriptor', 'null boundary descriptor')

    const descriptorSlot = allocPtrSlot()
    try {
      if (api.convertStringSecurityDescriptorToSecurityDescriptorW(spec.sddl, 1, descriptorSlot, null) === 0) {
        throwLastError(api, 'ConvertStringSecurityDescriptorToSecurityDescriptorW', 'private namespace')
      }
      descriptor = decodePtr(descriptorSlot) ?? undefined
      if (descriptor === undefined) throwLastError(api, 'ConvertStringSecurityDescriptorToSecurityDescriptorW', 'null security descriptor')
    } finally {
      freeAllocation(descriptorSlot)
    }

    const attributes = Buffer.alloc(24)
    attributes.writeUInt32LE(24, 0)
    attributes.writeBigUInt64LE(ptrAddress(descriptor), 8)
    attributes.writeUInt32LE(0, 16)
    const attributesPtr = allocBytes(attributes.length)
    try {
      encodeBytes(attributesPtr, attributes)
      namespace = api.createPrivateNamespaceW(attributesPtr, boundary, `dsh-private-namespace-${randomUUID()}`)
    } finally {
      freeAllocation(attributesPtr)
    }
    if (isInvalidHandle(namespace)) throwLastError(api, 'CreatePrivateNamespaceW', 'private namespace')

    const inheritedSlot = allocPtrSlot()
    try {
      const currentProcess = api.getCurrentProcess()
      if (api.duplicateHandle(currentProcess, namespace, currentProcess, inheritedSlot, 0, 1, abi.DUPLICATE_SAME_ACCESS) === 0) {
        throwLastError(api, 'DuplicateHandle', 'inheritable private namespace handle')
      }
      inherited = decodePtr(inheritedSlot) ?? undefined
      if (inherited === undefined) throwLastError(api, 'DuplicateHandle', 'null inherited namespace handle')
    } finally {
      freeAllocation(inheritedSlot)
    }

    const handle = inherited
    const namespaceRoot = namespace
    const boundaryDescriptor = boundary
    const securityDescriptor = descriptor
    const sid = capabilitySid
    const environment = spec.environment.map(([name, value]) => [name, value.replaceAll('{handle}', `0x${handle.toString(16)}`)] as const)
    const parts = { sid, handle, namespace: namespaceRoot, boundary: boundaryDescriptor, descriptor: securityDescriptor }
    const result = new PrivateNamespace(sid, [handle], environment, (releaseApi) => {
      releasePrivateNamespace(releaseApi, parts)
    })
    capabilitySid = undefined
    boundary = undefined
    descriptor = undefined
    namespace = undefined
    inherited = undefined
    return result
  } catch (error) {
    const failures: unknown[] = [error]
    if (inherited !== undefined && api.closeHandle(inherited) === 0) failures.push(new Error(`CloseHandle(inherited namespace) failed (Win32 ${api.getLastError()})`))
    if (namespace !== undefined && api.closePrivateNamespace(namespace, 1) === 0) failures.push(new Error(`ClosePrivateNamespace failed (Win32 ${api.getLastError()})`))
    if (descriptor !== undefined) api.localFree(descriptor)
    if (boundary !== undefined) api.deleteBoundaryDescriptor(boundary)
    if (capabilitySid !== undefined) api.localFree(capabilitySid)
    if (failures.length > 1) throw new AggregateError(failures, 'private namespace creation cleanup failed')
    throw error
  } finally {
    freeAllocation(boundarySlot)
    freeAllocation(sidSlot)
  }
}

/** Close every allocation, reporting the first failure but attempting all of them. */
interface PrivateNamespaceParts {
  sid: NativePtr
  handle: NativePtr
  namespace: NativePtr
  boundary: NativePtr
  descriptor: NativePtr
}

function releasePrivateNamespace(api: Win32Bindings, parts: PrivateNamespaceParts): void {
  const failures: unknown[] = []
  if (api.closeHandle(parts.handle) === 0) failures.push(new Error(`CloseHandle(private namespace handle) failed (Win32 ${api.getLastError()})`))
  if (api.closePrivateNamespace(parts.namespace, 1) === 0) failures.push(new Error(`ClosePrivateNamespace failed (Win32 ${api.getLastError()})`))
  if (!isNullPtr(api.localFree(parts.descriptor))) failures.push(new Error(`LocalFree(private namespace descriptor) failed (Win32 ${api.getLastError()})`))
  api.deleteBoundaryDescriptor(parts.boundary)
  if (!isNullPtr(api.localFree(parts.sid))) failures.push(new Error(`LocalFree(private namespace SID) failed (Win32 ${api.getLastError()})`))
  if (failures.length > 0) throw new AggregateError(failures, `private namespace destroy completed with ${failures.length} cleanup failure(s)`)
}

/** Read the token's user SID as text so a provider can derive its capability SID. */
function tokenUserSidText(api: Win32Bindings, token: NativePtr): string {
  const neededSlot = allocUint32()
  try {
    api.getTokenInformation(token, abi.TokenUser, null, 0, neededSlot) // expected ERROR_INSUFFICIENT_BUFFER
    const needed = decodeUint32(neededSlot)
    if (needed < 8) throwLastError(api, 'GetTokenInformation', `TokenUser size ${needed}`)
    const buffer = Buffer.alloc(needed)
    if (api.getTokenInformation(token, abi.TokenUser, buffer, buffer.length, neededSlot) === 0) {
      throwLastError(api, 'GetTokenInformation', 'TokenUser')
    }
    const sid = decodePtrAt(buffer, 0)
    if (sid === null || api.isValidSid(sid) === 0) {
      throwLastError(api, 'GetTokenInformation', 'TokenUser SID is null or invalid')
    }
    return sidText(sid)
  } finally {
    freeAllocation(neededSlot)
  }
}

/** Format a binary SID as `S-1-<authority>-<subauthorities…>`. */
function sidText(sid: NativePtr): string {
  if (decodeUint8At(sid, 0) !== 1) throw new Error('unsupported SID revision')
  const authority = Array.from({ length: 6 }, (_, index) => decodeUint8At(sid, 2 + index))
    .reduce((value, byte) => value * 256 + byte, 0)
  const count = decodeUint8At(sid, 1)
  const subAuthorities = Array.from({ length: count }, (_, index) => String(decodeUint32At(sid, 8 + index * 4)))
  const authorityText = authority < 2 ** 32 ? String(authority) : `0x${authority.toString(16)}`
  return `S-1-${authorityText}-${subAuthorities.join('-')}`
}
