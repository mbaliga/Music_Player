import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHomeNetworkHost, isLoopbackHost } from '../src/net/home-network.js';

test('home network: loopback, private and link-local ranges, unique-local IPv6, and home-only names', () => {
  for (const h of ['localhost', '127.0.0.1', '127.5.5.5', '[::1]', '10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.20', '169.254.3.3',
    '[fd12:3456::1]', 'fd00::5', 'fe80::1', 'nas', 'jukebox', 'nas.local', 'pi.lan', 'box.home.arpa', 'srv.internal', 'NAS.LOCAL.']) assert.equal(isHomeNetworkHost(h), true, h);
});

test('home network: public addresses and names are not', () => {
  for (const h of ['', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.0.1', '11.0.0.1', '203.0.113.9', '256.1.1.1', 'music.example.com',
    'local.example.com', '2001:db8::1', '[2606:4700::1111]', 'localhost.example.com']) assert.equal(isHomeNetworkHost(h), false, h);
  assert.equal(isLoopbackHost('192.168.1.1'), false);
});
