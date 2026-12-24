import { describe, expect, it } from 'vitest';
import { clientIp, visitorKey } from '../index.js';

// A proxy on the server sets both of these to the Cloudflare server's address.
const EDGE = { 'x-forwarded-for': '172.70.1.1', 'x-real-ip': '172.70.1.1' };

describe('clientIp', () => {
  it("is the visitor's address Cloudflare sends, not the Cloudflare server's", () => {
    expect(clientIp(new Headers({ ...EDGE, 'cf-connecting-ip': '203.0.113.7' }))).toBe('203.0.113.7');
    expect(clientIp(new Headers({ ...EDGE, 'cf-connecting-ip': '2001:db8::7' }))).toBe('2001:db8::7');
  });

  it('never reads x-forwarded-for, which a client can also write', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '203.0.113.7' }))).toBeUndefined();
  });

  it('falls back to x-real-ip off Cloudflare, and to nothing without either', () => {
    expect(clientIp(new Headers({ 'x-real-ip': ' 198.51.100.2 ' }))).toBe('198.51.100.2');
    expect(clientIp(new Headers({ 'cf-connecting-ip': ' ', 'x-real-ip': '198.51.100.2' }))).toBe('198.51.100.2');
    expect(clientIp(new Headers())).toBeUndefined();
  });
});

describe('visitorKey', () => {
  const key = (ip: string) => visitorKey(new Headers({ 'cf-connecting-ip': ip }));

  it.each([
    // IPv4: the address, also when it is written as IPv6.
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:198.51.100.7', '198.51.100.7'],
    ['::FFFF:198.51.100.7', '198.51.100.7'],
    // IPv6: the /64, however the address is written.
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002:ffff::1', '2001:db8:1:2::/64'],
    ['2001:DB8:1:2::abcd', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:db8:85a3:8d3:1319:8a2e:370:7348', '2001:db8:85a3:8d3::/64'],
    // A /64 that unrelated visitors share: loopback, IPv4 in hex, Teredo.
    ['::1', '::1'],
    ['::ffff:c000:201', '::ffff:c000:201'],
    ['2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:0:4136:e378:8000:63bf:3fff:fdd2'],
    // Not an address: as it is.
    ['2001:db8:1:2::zzzz', '2001:db8:1:2::zzzz'],
    ['1:2:3:4:5:6:7:', '1:2:3:4:5:6:7:'],
    ['1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7:8:9'],
    ['1:2:3:4::5:6:7:8', '1:2:3:4::5:6:7:8'],
    ['1::2::3', '1::2::3'],
    ['not:an:address', 'not:an:address'],
  ])('%s counts as %s', (ip, expected) => {
    expect(key(ip)).toBe(expected);
  });

  it('tells neighbouring /64s apart', () => {
    expect(key('2001:db8:1:3::1')).not.toBe(key('2001:db8:1:2::1'));
  });

  it('is one key for every request without an address', () => {
    expect(visitorKey(new Headers())).toBe('unknown');
  });
});
