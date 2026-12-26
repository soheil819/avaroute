import Foundation

@main struct MacProxyChecks {
    static func main() throws {
        let config: [String:Any]=[
            "HTTPEnable":0, "HTTPProxy":"previous.invalid", "HTTPPort":3200,
            "ExceptionsList":["*.fixture.invalid"], "FTPEnable":0
        ]
        let lease=try MacProxyLease(serviceID:"fixture",http:28371,socks:28372,original:config)
        let roundTrip=try PropertyListDecoder().decode(MacProxyLease.self,from:PropertyListEncoder().encode(lease))
        let applied=roundTrip.applying(to:config)
        precondition(applied["HTTPSProxy"] as? String == "127.0.0.1")
        precondition(applied["HTTPSPort"] as? Int == 28371)
        precondition(applied["SOCKSPort"] as? Int == 28372)
        precondition(applied["ExceptionsList"] as? [String] == ["*.fixture.invalid"])
        let restored=try roundTrip.restoring(applied)
        precondition(NSDictionary(dictionary:config).isEqual(to:restored))
        let stoppedBeforeApply=try roundTrip.restoring(config)
        precondition(NSDictionary(dictionary:config).isEqual(to:stoppedBeforeApply))

        var edited=applied
        edited["HTTPSProxy"]="new.invalid"
        edited["HTTPSPort"]=25252
        edited["SOCKSEnable"]=0
        edited["ExceptionsList"]=["*.new.invalid"]
        let merged=try roundTrip.restoring(edited)
        precondition(merged["HTTPSProxy"] as? String == "new.invalid")
        precondition(merged["HTTPSPort"] as? Int == 25252)
        precondition(merged["HTTPProxy"] as? String == "previous.invalid")
        precondition(merged["SOCKSEnable"] as? Int == 0 && merged["SOCKSPort"] == nil)
        precondition(merged["ExceptionsList"] as? [String] == ["*.new.invalid"])
        precondition(MacProxyLease.hasProxy(["ProxyAutoConfigEnable":true]))
        precondition(MacProxyLease.hasProxy(["ProxyAutoDiscoveryEnable":1]))
        precondition(MacProxyLease.hasProxy(["SOCKSEnable":true]))
        precondition(!MacProxyLease.hasProxy(config))
        let servers=try MacProxyLease.dnsServers("1.1.1.1, 2606:4700:4700::1111 1.1.1.1")
        precondition(servers == ["1.1.1.1","2606:4700:4700::1111"])
        for bad in ["","resolver.invalid","https://1.1.1.1","1.1.1.1:53","01.1.1.1","0.0.0.0","255.255.255.255",
                    "224.1.2.3","::","::ffff:0.0.0.0","fe80::1","ff02::1","1.0.0.1 1.1.1.1 9.9.9.9 8.8.8.8 8.8.4.4"] {
            precondition((try? MacProxyLease.dnsServers(bad)) == nil, "Accepted invalid resolver: " + bad)
        }
        let addressKey=MacProxyLease.dnsKey
        let prior:[String:Any]=[addressKey:["192.168.10.1","192.168.10.2"],"SearchDomains":["lan"]]
        let dnsLease=try MacProxyLease(serviceID:"fixture",http:0,socks:0,original:prior,dns:servers)
        let journal=try PropertyListDecoder().decode(MacProxyLease.self,from:PropertyListEncoder().encode(dnsLease))
        var now=journal.applying(to:prior)
        precondition(now[addressKey] as? [String] == servers)
        precondition(now["SearchDomains"] as? [String] == ["lan"] && now["HTTPEnable"] == nil)
        now["SearchDomains"]=["updated.lan"]
        let dnsRestored=try journal.restoring(now)
        precondition(dnsRestored[addressKey] as? [String] == prior[addressKey] as? [String])
        precondition(dnsRestored["SearchDomains"] as? [String] == ["updated.lan"])
        now[addressKey]=["8.8.8.8"]
        let externalDNS=try journal.restoring(now)
        precondition(externalDNS[addressKey] as? [String] == ["8.8.8.8"])
        let auto=try MacProxyLease(serviceID:"fixture",http:0,socks:0,original:[:],dns:servers)
        let automaticRestored=try auto.restoring(auto.applying(to:[:]))
        precondition(automaticRestored[addressKey] == nil)
        precondition(roundTrip.dns == nil && roundTrip.managedDNS == nil)
        let portKey=MacManagedDNSLease.portKey
        let before:[String:Any]=[addressKey:["192.168.10.1"],portKey:53,"SearchDomains":["office.lan"]]
        let managed=try MacManagedDNSLease(port:34567,original:before)
        let combined=try MacProxyLease(serviceID:"fixture",http:28371,socks:28372,original:config,managedDNS:managed)
        let decoded=try PropertyListDecoder().decode(MacProxyLease.self,from:PropertyListEncoder().encode(combined))
        let appliedManaged=decoded.managedDNS!.applying(to:before)
        precondition(decoded.managedDNS!.matches(appliedManaged))
        precondition(appliedManaged[addressKey] as? [String]==["127.0.0.1"] && appliedManaged[portKey] as? Int==34567)
        let restoredManaged=try decoded.managedDNS!.restoring(appliedManaged)
        precondition(NSDictionary(dictionary:before).isEqual(to:restoredManaged))
        let autoManaged=try MacManagedDNSLease(port:34567,original:[:])
        precondition(try! autoManaged.restoring(autoManaged.applying(to:[:])).isEmpty)
        var editedManaged=appliedManaged
        editedManaged[addressKey]=["8.8.8.8"];editedManaged["SearchDomains"]=["new.lan"]
        let mergedManaged=try managed.restoring(editedManaged)
        precondition(mergedManaged[addressKey] as? [String]==["8.8.8.8"])
        precondition(mergedManaged[portKey] as? Int==53)
        precondition(mergedManaged["SearchDomains"] as? [String]==["new.lan"])
        let restoredProxy=try decoded.restoring(decoded.applying(to:config))
        precondition(NSDictionary(dictionary:config).isEqual(to:restoredProxy))
        print("Combined DNS+proxy journal: manual/auto restore, backward decode, external edit preservation PASS")
        print("DNS lease: IPv4/IPv6 validation, DNS-only settings, preserve external edits, restore manual and automatic DNS.")
        print("Proxy lease: enable, rollback, stale recovery, external changes, and PAC conflict checks passed.")
    }
}
