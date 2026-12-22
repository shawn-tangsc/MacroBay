import { BlockList, isIP } from 'node:net'

/**
 * 非公网地址判定（SSRF 守卫用；出口 IP 自检自己那份保持原口径不动）：
 * 回环、私网、链路本地、CGNAT、组播、保留/文档段，以及 IPv6 的未指定/回环/唯一本地/链路本地/组播/文档段。
 * IPv4 映射地址（`::ffff:a.b.c.d`）由 Node `BlockList` 按内嵌 IPv4 规则判定。
 */
const NON_PUBLIC_ADDRESSES = new BlockList()
// IPv4
NON_PUBLIC_ADDRESSES.addSubnet('0.0.0.0', 8, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('10.0.0.0', 8, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('100.64.0.0', 10, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('127.0.0.0', 8, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('169.254.0.0', 16, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('172.16.0.0', 12, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('192.0.0.0', 24, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('192.0.2.0', 24, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('192.168.0.0', 16, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('198.18.0.0', 15, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('198.51.100.0', 24, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('203.0.113.0', 24, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('224.0.0.0', 4, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('240.0.0.0', 4, 'ipv4')
NON_PUBLIC_ADDRESSES.addSubnet('255.255.255.255', 32, 'ipv4')
// IPv6
NON_PUBLIC_ADDRESSES.addSubnet('::', 128, 'ipv6')
NON_PUBLIC_ADDRESSES.addSubnet('::1', 128, 'ipv6')
NON_PUBLIC_ADDRESSES.addSubnet('::', 96, 'ipv6')
NON_PUBLIC_ADDRESSES.addSubnet('fc00::', 7, 'ipv6')
NON_PUBLIC_ADDRESSES.addSubnet('fe80::', 10, 'ipv6')
NON_PUBLIC_ADDRESSES.addSubnet('ff00::', 8, 'ipv6')
NON_PUBLIC_ADDRESSES.addSubnet('2001:db8::', 32, 'ipv6')

/** 不是合法 IP，或落在非公网网段 → true（fail-closed：认不出就拦）。 */
export function isNonPublicAddress(address: string): boolean {
  const version = isIP(address)
  if (version !== 4 && version !== 6) return true
  return NON_PUBLIC_ADDRESSES.check(address, version === 4 ? 'ipv4' : 'ipv6')
}
