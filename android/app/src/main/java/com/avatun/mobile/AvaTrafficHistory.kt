package com.avatun.mobile

import android.app.DatePickerDialog
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.os.SystemClock
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/** Daily totals only, in the app's non-backed-up storage. No URLs, destinations, credentials or packet data. */
internal object AvaTrafficHistory {
    private val engines=setOf("xray","wireguard","amneziawg","openvpn","sstp","anyconnect","mmdssh")
    private val accumulators=mutableMapOf<String,DailyTrafficAccumulator>()
    private val writer=Executors.newSingleThreadExecutor()
    private var db:SQLiteDatabase?=null // writer thread only, separately in each service process
    private var prunedDay=""
    private fun format(date:Date)=SimpleDateFormat("yyyy-MM-dd",Locale.US).format(date)
    fun today()=format(Date())
    fun oldest()=format(Calendar.getInstance().apply{add(Calendar.DAY_OF_YEAR,-59)}.time)
    fun parseDay(day:String):Date? {
        if(!Regex("\\d{4}-\\d{2}-\\d{2}").matches(day))return null
        return runCatching { SimpleDateFormat("yyyy-MM-dd",Locale.US).apply{isLenient=false}.parse(day) }.getOrNull()
    }
    fun validRange(from:String,to:String)=parseDay(from)!=null&&parseDay(to)!=null&&from>=oldest()&&to<=today()&&from<=to
    private fun database(context:Context):SQLiteDatabase {
        db?.let{return it}
        val file=File(context.noBackupFilesDir,"ava-traffic-history.db")
        val created=SQLiteDatabase.openOrCreateDatabase(file,null)
        try {
            created.enableWriteAheadLogging()
            created.execSQL("CREATE TABLE IF NOT EXISTS daily (day TEXT NOT NULL, engine TEXT NOT NULL, up INTEGER NOT NULL, down INTEGER NOT NULL, samples INTEGER NOT NULL, gaps INTEGER NOT NULL, PRIMARY KEY(day,engine))")
            db=created
            return created
        } catch(e:Exception){created.close();throw e}
    }
    private fun prune(d:SQLiteDatabase){
        val day=today()
        if(prunedDay!=day){d.delete("daily","day < ?",arrayOf(oldest()));prunedDay=day}
    }
    /** Fast native path: only memory arithmetic; disk I/O runs on a separate serialized worker. */
    @Synchronized fun observe(context:Context,engine:String,session:String,up:Long,down:Long,at:Long=SystemClock.elapsedRealtime(),force:Boolean=false){
        if(engine !in engines)return
        val acc=accumulators.getOrPut(engine){DailyTrafficAccumulator()}
        write(context.applicationContext,engine,acc.sample(session,at,today(),up,down,force))
    }
    @Synchronized fun finish(context:Context,engine:String){
        val acc=accumulators.remove(engine)?:return
        write(context.applicationContext,engine,acc.flush())
    }
    private fun write(context:Context,engine:String,buckets:List<DailyTrafficAccumulator.Bucket>){
        if(buckets.isEmpty())return
        writer.execute {
            // Diagnostics must never stop the live VPN on a database error.
            runCatching {
                val d=database(context)
                d.beginTransactionNonExclusive()
                try {
                    for(b in buckets){
                        if(b.day<oldest()||b.day>today())continue
                        d.execSQL("INSERT OR IGNORE INTO daily VALUES(?,?,0,0,0,0)",arrayOf(b.day,engine))
                        d.execSQL("UPDATE daily SET up=up+?,down=down+?,samples=samples+?,gaps=gaps+? WHERE day=? AND engine=?",
                            arrayOf(b.up,b.down,b.samples,b.gaps,b.day,engine))
                    }
                    prune(d)
                    d.setTransactionSuccessful()
                }finally{d.endTransaction()}
            }.onFailure { android.util.Log.w("AvaTrafficHistory","Daily counter write unavailable") }
        }
    }
    fun pruneOnAccess(context:Context) {
        writer.execute { runCatching { prune(database(context)) } }
    }
    fun report(context:Context,from:String,to:String,promise:Promise){
        if(!validRange(from,to)){promise.reject("E_HISTORY_RANGE","Choose an inclusive date range in the last 60 days.");return}
        writer.execute {
            try {
                val d=database(context)
                prune(d)
                val result=Arguments.createArray()
                d.rawQuery("SELECT day,engine,up,down,samples,gaps FROM daily WHERE day BETWEEN ? AND ? ORDER BY day,engine",arrayOf(from,to)).use{c->
                    while(c.moveToNext())result.pushMap(Arguments.createMap().apply{
                        putString("day",c.getString(0));putString("engine",c.getString(1))
                        putDouble("up",c.getLong(2).toDouble());putDouble("down",c.getLong(3).toDouble())
                        putDouble("samples",c.getLong(4).toDouble());putDouble("gaps",c.getLong(5).toDouble())
                    })
                }
                promise.resolve(result)
            }catch(_:Exception){promise.reject("E_HISTORY_READ","Traffic history is unavailable.")}
        }
    }
}

class AvaTrafficHistoryPackage:ReactPackage {
    override fun createNativeModules(context:ReactApplicationContext):List<NativeModule> = listOf(AvaTrafficHistoryModule(context))
    override fun createViewManagers(context:ReactApplicationContext):List<ViewManager<*,*>> = emptyList()
}
class AvaTrafficHistoryModule(private val context:ReactApplicationContext):ReactContextBaseJavaModule(context){
    override fun getName()="AvaTrafficHistory"
    @ReactMethod fun bounds(promise:Promise) {
        AvaTrafficHistory.pruneOnAccess(context.applicationContext)
        promise.resolve(Arguments.createMap().apply{
            putString("oldest",AvaTrafficHistory.oldest());putString("today",AvaTrafficHistory.today())
        })
    }
    @ReactMethod fun report(from:String,to:String,promise:Promise)=AvaTrafficHistory.report(context,from,to,promise)
    @ReactMethod fun pickDate(initial:String,promise:Promise){
        val activity=context.currentActivity
        if(activity==null||activity.isFinishing){promise.resolve(null);return}
        activity.runOnUiThread{
            try{
                val oldest=AvaTrafficHistory.oldest()
                val today=AvaTrafficHistory.today()
                val selected=initial.coerceIn(oldest,today)
                val cal=Calendar.getInstance().apply{time=AvaTrafficHistory.parseDay(selected)?:Date()}
                val picker=DatePickerDialog(activity,{_,y,m,d->promise.resolve(String.format(Locale.US,"%04d-%02d-%02d",y,m+1,d))},
                    cal.get(Calendar.YEAR),cal.get(Calendar.MONTH),cal.get(Calendar.DAY_OF_MONTH))
                picker.datePicker.minDate=AvaTrafficHistory.parseDay(oldest)!!.time
                picker.datePicker.maxDate=System.currentTimeMillis()
                picker.setOnCancelListener{promise.resolve(null)}
                picker.show()
            }catch(_:Exception){promise.resolve(null)}
        }
    }
}
