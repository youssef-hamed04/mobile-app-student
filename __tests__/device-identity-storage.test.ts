import type * as DeviceModule from '@/services/device';

const mockStorage = new Map<string, string>();
let mockReadFails = false;

jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => {
    if (mockReadFails) throw new Error('Keystore busy');
    return mockStorage.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string) => void mockStorage.set(key, value),
  deleteItemAsync: async (key: string) => void mockStorage.delete(key),
}));

const load = () => {
  let mod!: typeof DeviceModule;
  jest.isolateModules(() => {
    mod = jest.requireActual<typeof DeviceModule>('@/services/device');
  });
  return mod;
};

// The device id is what the backend has approved. Losing it makes the student
// ask an administrator to register the phone again.
it('never replaces the registered device identity because a read failed', async () => {
  mockStorage.set('device.secret', 'registered-secret');
  mockStorage.set('device.id', 'registered-id');
  const device = load();

  mockReadFails = true;
  await expect(device.getDeviceIdentity()).rejects.toThrow('Keystore busy');
  expect(mockStorage.get('device.secret')).toBe('registered-secret');
  expect(mockStorage.get('device.id')).toBe('registered-id');

  mockReadFails = false;
  await expect(device.getDeviceIdentity()).resolves.toMatchObject({ deviceId: 'registered-id' });
});
