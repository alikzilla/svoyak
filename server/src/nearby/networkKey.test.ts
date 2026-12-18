import { describe, expect, it } from 'vitest';
import { isPrivateAddress, networkKey, networkOf } from './networkKey.js';

describe('networkOf', () => {
  it('IPv4 за одним роутером — одна сеть', () => {
    expect(networkOf('85.117.96.10')).toBe('v4:85.117.96.10');
    expect(networkOf('85.117.96.11')).not.toBe(networkOf('85.117.96.10'));
  });

  it('IPv6 делит сеть по префиксу /64', () => {
    const laptop = networkOf('2a02:2168:8b0a:1200:1c2f:aa:3b:1');
    const phone = networkOf('2a02:2168:8b0a:1200::77');
    expect(laptop).toBe('v6:2a02:2168:8b0a:1200');
    expect(phone).toBe(laptop);
    expect(networkOf('2a02:2168:8b0a:1201::77')).not.toBe(laptop);
  });

  it('раскрывает сокращённые записи и ведущие нули', () => {
    expect(networkOf('2001:db8::1')).toBe('v6:2001:db8:0:0');
    expect(networkOf('2001:0db8:0000:0000::1')).toBe('v6:2001:db8:0:0');
  });

  it('локальный сервер — вся сеть одна', () => {
    for (const ip of ['192.168.1.5', '10.0.0.2', '172.20.1.1', '127.0.0.1', '::1', 'fd00::5', '::ffff:192.168.0.3']) {
      expect(isPrivateAddress(ip)).toBe(true);
      expect(networkOf(ip)).toBe('lan');
    }
    expect(isPrivateAddress('172.32.0.1')).toBe(false);
  });

  it('мусор и пустота — не сеть', () => {
    expect(networkOf(null)).toBeNull();
    expect(networkOf('')).toBeNull();
    expect(networkOf('not-an-ip')).toBeNull();
    expect(networkOf('1:2:3::4::5')).toBeNull();
  });
});

describe('networkKey', () => {
  it('хэширует сеть, а не хранит адрес', async () => {
    const key = await networkKey('85.117.96.10');
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(await networkKey('85.117.96.10')).toBe(key);
    expect(await networkKey('85.117.96.11')).not.toBe(key);
    expect(await networkKey(null)).toBeNull();
  });
});
