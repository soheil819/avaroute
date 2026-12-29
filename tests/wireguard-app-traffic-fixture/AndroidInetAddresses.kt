package android.net
import java.net.InetAddress
object InetAddresses {
    @JvmStatic fun parseNumericAddress(value: String): InetAddress {
        require(value.matches(Regex("[0-9.]+")) || (':' in value && value.matches(Regex("[0-9a-fA-F:]+"))))
        return InetAddress.getByName(value)
    }
}
