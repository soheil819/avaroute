package com.avatun.mobile

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import android.os.Bundle
import android.widget.TextView

/** Lab-only normal Android VPN consent; no system permission bypass. */
class ProtocolLabConsentActivity:Activity(){
 override fun onCreate(savedInstanceState:Bundle?){
  super.onCreate(savedInstanceState)
  if(!packageName.endsWith(".lab")){finish();return}
  setContentView(TextView(this).apply{text="AvaRoute Lab — VPN test consent"})
  val consent=VpnService.prepare(this)
  if(consent!=null)startActivityForResult(consent,100) else finish()
 }
 override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?){
  super.onActivityResult(requestCode,resultCode,data)
  if(requestCode==100)finish()
 }
}
