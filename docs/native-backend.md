# Windows: what runs native, what still runs netsh

The elevated copy runs these in-process (`crates/octet/src/win.rs`, `ics.rs`, `net.rs`):

| Operation | API |
| --- | --- |
| Static or DHCP primary address | WMI `Win32_NetworkAdapterConfiguration.EnableStatic` / `EnableDHCP`, then typed-in addresses (DHCP) and default routes deleted through `MSFT_NetIPAddress` / `MSFT_NetRoute` in the active and persistent stores |
| Advanced addresses and gateways | `MSFT_NetIPAddress.Create` / `MSFT_NetRoute.Create` (route metric 0 = automatic), deleted per store |
| Enable / disable adapter | WMI `Win32_NetworkAdapter.Enable` / `Disable`, by interface index |
| Interface metric, incl. automatic | IP Helper `SetIpInterfaceEntry` now; the Tcpip `InterfaceMetric` registry value for after a restart (deleted = automatic: no API empties it) |
| DNS, DHCP release / renew, flush | IP Helper / DHCP client API (unchanged) |
| Internet Sharing | ICS COM `INetSharingManager` / `INetSharingConfiguration` |

Still netsh: **DHCP/static coexistence** only. No documented public API found yet (not in `MSFT_NetIPInterface`).

Checked live on the Npcap loopback adapter (2026-11-10), each step in both stores: static address + gateway + DNS (~350 ms), Advanced add and remove (~100 ms), back to DHCP with an extra address and coexistence on (~420 ms), last extra removed with coexistence off, metric manual and automatic surviving a disable/enable, enable/disable. Internet Sharing not yet checked (needs a real Ethernet adapter).

## To check by hand: back to DHCP with the cable out

Given a fixed address while the cable is out, Windows saves it but keeps `EnableDHCP` at 1 and sets `DisableDhcpOnConnect` to 1: DHCP goes off once the cable is in. Seen here on Windows 11 with a USB Ethernet adapter (2026-12-30), and by others ([NetSwitch issue 7](https://github.com/AlexeyDesyatnik/NetSwitch/issues/7), [netsh static address mysteries](https://chentiangemalc.wordpress.com/2011/03/14/netsh-static-ipv4-address-mysteries/)). Microsoft documents no such value. Octet uses it in two places:

- **Reading** (`on_dhcp` in [adapters.rs](../crates/octet/src/adapters.rs)): not connected, the value 1 and a saved address mean a fixed address. Read as DHCP, picking Automatic changed nothing and the address stayed.
- **Back to DHCP** (`set_address` in [win.rs](../crates/octet/src/win.rs)): the value is removed. [Simple IP Config issue 60](https://github.com/KurtisLiggett/Simple-IP-Config/issues/60) reports that Windows otherwise ignores the switch.

The way back is still to be confirmed on a real adapter and a network with DHCP:

1. Use an adapter that is not your only way online. Note its settings.
2. Pull the cable. In Octet set it to Manual, for example `192.168.77.10/24`, and Apply.
3. Still unplugged, set IP and DNS to Automatic and Apply.
4. Read the interface. This changes nothing:

   ```powershell
   $g = (Get-NetAdapter -Name "Ethernet").InterfaceGuid; Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\$g" | Select-Object EnableDHCP, DisableDhcpOnConnect, IPAddress
   ```

5. Plug the cable in and wait 15 seconds. **Pass:** the adapter gets an address from DHCP, `EnableDHCP` is 1 and `192.168.77.10` is gone.
6. Do steps 2 to 5 again, with a restart before step 5.

If it fails, keep the output of step 4 from before and after plugging in.
