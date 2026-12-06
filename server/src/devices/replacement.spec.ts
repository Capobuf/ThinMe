import { sameHardware, withReplacements } from './devices.service.js';
import type { DeviceSummary, Hardware } from './devices.types.js';

const vm: Hardware = {
  uuid: '420eb8f2-3ffb-5103-37a3-67be0bdcb9a9',
  vendor: 'VMware, Inc.',
  serial: 'VMware-42 0e b8',
};

describe('sameHardware', () => {
  it('needs one equal firmware identifier and none different', () => {
    expect(sameHardware(vm, { ...vm })).toBe(true);
    expect(sameHardware(vm, { ...vm, uuid: null })).toBe(true);
    expect(sameHardware(vm, { ...vm, serial: null })).toBe(true);
    // Conflicting signals: a clone keeping the serial, or a board swap keeping the UUID.
    expect(sameHardware(vm, { ...vm, uuid: vm.uuid!.replace('4', '5') })).toBe(
      false,
    );
    expect(sameHardware(vm, { ...vm, serial: 'other' })).toBe(false);
    // The same serial from another vendor is another machine.
    expect(
      sameHardware(vm, { uuid: null, vendor: 'LENOVO', serial: vm.serial }),
    ).toBe(false);
    expect(sameHardware(vm, { uuid: null, vendor: null, serial: null })).toBe(
      false,
    );
    expect(sameHardware(vm, null)).toBe(false);
  });
});

describe('withReplacements', () => {
  const device = (
    id: string,
    enrollment: DeviceSummary['enrollment'],
    presence: DeviceSummary['presence'],
    hardware: Hardware | null = vm,
  ) =>
    ({
      id,
      enrollment,
      presence,
      hardware,
      replacement: null,
    }) as DeviceSummary;

  it('moves a request into the row of the one offline device with its hardware', () => {
    const old = device('old', 'adopted', 'offline');
    const request = device('new', 'pending', 'online');
    expect(withReplacements([old, request])).toEqual([
      { ...old, replacement: request },
    ]);
  });

  it('keeps every ambiguous request in its own row', () => {
    const cases = [
      // The old device is still online, or its state is unknown.
      [device('old', 'adopted', 'online'), device('new', 'pending', 'online')],
      [device('old', 'adopted', 'unknown'), device('new', 'pending', 'online')],
      // Two devices with the same firmware identity (clones).
      [
        device('a', 'adopted', 'offline'),
        device('b', 'registered', 'offline'),
        device('new', 'pending', 'online'),
      ],
      // Two requests for the same device.
      [
        device('old', 'adopted', 'offline'),
        device('new', 'pending', 'online'),
        device('new2', 'pending', 'online'),
      ],
      // No usable hardware.
      [
        device('old', 'adopted', 'offline', null),
        device('new', 'pending', 'online', null),
      ],
      // Revoked devices are not replaced.
      [device('old', 'revoked', 'offline'), device('new', 'pending', 'online')],
    ];
    for (const devices of cases) {
      expect(withReplacements(devices)).toEqual(devices);
    }
  });
});
