import { describe, expect, it, vi } from 'vitest'
import koffi from 'koffi'

import { allocBytes, encodePtr, encodeUint32, ptrAddress } from '../src/ffi.ts'
import type { NativePtr, Win32Bindings } from '../src/ffi.ts'
import { createPrivateNamespace, PrivateNamespace } from '../src/private-namespace.ts'
import type { PrivateNamespaceProvider } from '../src/private-namespace.ts'

interface NamespaceMocks {
  convertStringSidToSidW: ReturnType<typeof vi.fn>
  createBoundaryDescriptorW: ReturnType<typeof vi.fn>
  addSidToBoundaryDescriptor: ReturnType<typeof vi.fn>
  createPrivateNamespaceW: ReturnType<typeof vi.fn>
  closePrivateNamespace: ReturnType<typeof vi.fn>
  closeHandle: ReturnType<typeof vi.fn>
  duplicateHandle: ReturnType<typeof vi.fn>
  deleteBoundaryDescriptor: ReturnType<typeof vi.fn>
}

function namespaceApi(): { api: Win32Bindings; mocks: NamespaceMocks } {
  const sid = allocBytes(12)
  const userSid = allocBytes(28)
  const userSidBytes = Buffer.from([1, 5, 0, 0, 0, 0, 0, 5, 21, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0])
  koffi.encode(userSid, 'uint8', userSidBytes, userSidBytes.length)
  const securityDescriptor = allocBytes(32)
  const mocks: NamespaceMocks = {
    convertStringSidToSidW: vi.fn((_text: string, slot: NativePtr) => {
      encodePtr(slot, sid)
      return 1
    }),
    createBoundaryDescriptorW: vi.fn(() => 20n as NativePtr),
    addSidToBoundaryDescriptor: vi.fn((slot: NativePtr) => {
      encodePtr(slot, 21n as NativePtr)
      return 1
    }),
    createPrivateNamespaceW: vi.fn((attributes: NativePtr) => {
      expect(koffi.decode(attributes, 'uint32')).toBe(24)
      return 40n as NativePtr
    }),
    closePrivateNamespace: vi.fn(() => 1),
    closeHandle: vi.fn(() => 1),
    duplicateHandle: vi.fn((_sourceProcess: NativePtr, _source: NativePtr, _targetProcess: NativePtr, slot: NativePtr) => {
      encodePtr(slot, 41n as NativePtr)
      return 1
    }),
    deleteBoundaryDescriptor: vi.fn(),
  }
  const api = {
    ...mocks,
    getTokenInformation: (_token: NativePtr, _class: number, info: Buffer | null, _length: number, needed: NativePtr) => {
      encodeUint32(needed, 16)
      if (info === null) return 0
      info.writeBigUInt64LE(ptrAddress(userSid), 0)
      return 1
    },
    isValidSid: () => 1,
    convertStringSecurityDescriptorToSecurityDescriptorW: (_text: string, _revision: number, slot: NativePtr) => {
      encodePtr(slot, securityDescriptor)
      return 1
    },
    getCurrentProcess: () => -1n as NativePtr,
    localFree: () => 0n as NativePtr,
  } as unknown as Win32Bindings
  return { api, mocks }
}

function provider(environment: readonly (readonly [string, string])[] = [['DSH_TEST_HANDLE', '{handle}']]): PrivateNamespaceProvider {
  return {
    contractVersion: 1,
    describe: vi.fn(() => ({
      capabilitySid: 'S-1-5-21-1-2-3-4242',
      sddl: 'D:(A;OICI;0x0002000F;;;AU)(A;OICI;0x0002000F;;;S-1-5-21-1-2-3-4242)S:(ML;OICI;NW;;;LW)',
      environment,
    })),
  }
}

describe('createPrivateNamespace', () => {
  it('materializes the provider description and expands the handle placeholder', () => {
    const { api, mocks } = namespaceApi()
    const namespace = createPrivateNamespace(api, 7n as NativePtr, 9n as NativePtr, provider())
    expect(namespace).toBeInstanceOf(PrivateNamespace)
    expect(namespace.handles).toEqual([41n])
    expect(namespace.environment).toEqual([['DSH_TEST_HANDLE', '0x29']])
    expect(mocks.convertStringSidToSidW).toHaveBeenCalledWith('S-1-5-21-1-2-3-4242', expect.anything())
    expect(mocks.createPrivateNamespaceW).toHaveBeenCalledTimes(1)
    expect(mocks.duplicateHandle).toHaveBeenCalledTimes(1)
    namespace.destroy(api)
    expect(mocks.closeHandle).toHaveBeenCalledWith(41n)
    expect(mocks.closePrivateNamespace).toHaveBeenCalledWith(40n, 1)
    expect(mocks.deleteBoundaryDescriptor).toHaveBeenCalled()
  })

  it('rejects an unknown provider contract version', () => {
    const { api, mocks } = namespaceApi()
    const incompatible = { contractVersion: 2, describe: vi.fn() } as unknown as PrivateNamespaceProvider
    expect(() => createPrivateNamespace(api, 7n as NativePtr, 9n as NativePtr, incompatible)).toThrow(/contract version/)
    expect(mocks.createPrivateNamespaceW).not.toHaveBeenCalled()
  })

  it('propagates a provider failure without creating a namespace', () => {
    const { api, mocks } = namespaceApi()
    const failing: PrivateNamespaceProvider = { contractVersion: 1, describe: () => { throw new Error('no capability') } }
    expect(() => createPrivateNamespace(api, 7n as NativePtr, 9n as NativePtr, failing)).toThrow('no capability')
    expect(mocks.createPrivateNamespaceW).not.toHaveBeenCalled()
  })

  it('cleans up when namespace creation fails', () => {
    const { api, mocks } = namespaceApi()
    mocks.createPrivateNamespaceW.mockReturnValue(-1n)
    expect(() => createPrivateNamespace(api, 7n as NativePtr, 9n as NativePtr, provider())).toThrow()
    expect(mocks.duplicateHandle).not.toHaveBeenCalled()
  })
})
