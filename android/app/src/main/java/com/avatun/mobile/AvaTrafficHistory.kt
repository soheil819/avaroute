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
import java.security.KeyStore
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import java.util.UUID

/** Daily totals in non-backed-up storage; a separate expiring, encrypted handoff carries the active subscription. No packet data or URLs in historical rows. */
internal object AvaTrafficHistory {
    private val engines=setOf("xray","wireguard","amneziawg","openvpn","sstp","l2tp","anyconnect","mmdssh")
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
            created.execSQL("CREATE TABLE IF NOT EXISTS comparison (day TEXT NOT NULL, engine TEXT NOT NULL, phone INTEGER NOT NULL, server INTEGER NOT NULL, intervals INTEGER NOT NULL, gaps INTEGER NOT NULL, PRIMARY KEY(day,engine))")
            created.execSQL("CREATE TABLE IF NOT EXISTS comparison_pending (id TEXT PRIMARY KEY, engine TEXT NOT NULL, created INTEGER NOT NULL, wall INTEGER NOT NULL, iv BLOB NOT NULL, encrypted BLOB NOT NULL)")
            created.execSQL("CREATE TABLE IF NOT EXISTS comparison_live (engine TEXT PRIMARY KEY,status TEXT NOT NULL,phoneAt INTEGER NOT NULL,serverAt INTEGER NOT NULL,duration INTEGER NOT NULL,up INTEGER NOT NULL,down INTEGER NOT NULL,matchedPhone INTEGER NOT NULL,matchedServer INTEGER NOT NULL,intervals INTEGER NOT NULL,gaps INTEGER NOT NULL,localGaps INTEGER NOT NULL)")
            created.execSQL("CREATE TABLE IF NOT EXISTS comparison_epoch (id INTEGER PRIMARY KEY CHECK(id=1), epoch INTEGER NOT NULL)")
            created.execSQL("INSERT OR IGNORE INTO comparison_epoch VALUES(1,0)")
            created.execSQL("CREATE TABLE IF NOT EXISTS manual_server (from_day TEXT NOT NULL,to_day TEXT NOT NULL,server INTEGER NOT NULL,same_scope INTEGER NOT NULL,PRIMARY KEY(from_day,to_day))")
            db=created
            return created
        } catch(e:Exception){created.close();throw e}
    }
    private fun prune(d:SQLiteDatabase){
        val day=today()
        if(prunedDay!=day){
            d.delete("daily","day < ?",arrayOf(oldest()))
            d.delete("comparison","day < ?",arrayOf(oldest()))
            d.delete("manual_server","from_day < ?",arrayOf(oldest()))
            d.delete("comparison_live","phoneAt < ?",arrayOf((System.currentTimeMillis()-60L*86_400_000L).toString()))
            prunedDay=day
        }
        d.delete("comparison_pending","created < ? OR created > ? OR wall < ? OR wall > ?",arrayOf(
            (SystemClock.elapsedRealtime()-120_000).toString(),SystemClock.elapsedRealtime().toString(),
            (System.currentTimeMillis()-120_000).toString(),System.currentTimeMillis().toString()))
    }
    /** Fast native path: only memory arithmetic; disk I/O runs on a separate serialized worker. */
    @Synchronized fun observe(context:Context,engine:String,session:String,up:Long,down:Long,at:Long=SystemClock.elapsedRealtime(),force:Boolean=false){
        if(engine !in engines)return
        AvaComparisonMonitor.observe(context,engine,session,up,down,at)
        val acc=accumulators.getOrPut(engine){DailyTrafficAccumulator()}
        write(context.applicationContext,engine,acc.sample(session,at,today(),up,down,force))
    }
    @Synchronized fun finish(context:Context,engine:String){
        AvaComparisonMonitor.finish(context,engine)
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
    private const val KEY_ALIAS="ava.comparison.handoff.v1"
    private fun key(create:Boolean):SecretKey? {
        val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        (ks.getKey(KEY_ALIAS,null) as? SecretKey)?.let{return it}
        if(!create)return null
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply{
            init(KeyGenParameterSpec.Builder(KEY_ALIAS,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun aad(id:String,engine:String,created:Long,wall:Long)=
        "$id|$engine|$created|$wall".toByteArray(Charsets.UTF_8)
    /** Replace any pending handoff; only a newly starting native session can consume it. */
    private fun prepareOnWriter(context:Context,engine:String,url:String):String? {
        val d=database(context)
        d.delete("comparison_pending",null,null)
        // Never send a background request with a plaintext bearer link.
        if(engine !in engines||!url.startsWith("https://",ignoreCase=true)||url.length !in 10..8192)return null
        val id=UUID.randomUUID().toString()
        val created=SystemClock.elapsedRealtime();val wall=System.currentTimeMillis()
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,key(true)!!)
        cipher.updateAAD(aad(id,engine,created,wall))
        val encrypted=cipher.doFinal(url.toByteArray(Charsets.UTF_8))
        d.execSQL("INSERT INTO comparison_pending VALUES(?,?,?,?,?,?)",arrayOf(id,engine,created,wall,cipher.iv,encrypted))
        return id
    }
    fun prepareComparison(context:Context,engine:String,url:String,promise:Promise){
        writer.execute {promise.resolve(runCatching{prepareOnWriter(context,engine,url)}.getOrNull())}
    }
    /** Quick tile calls this off the main thread after verifying the stored profile fingerprint. */
    fun prepareComparisonSync(context:Context,engine:String,url:String):String?=
        runCatching { writer.submit<String?>{prepareOnWriter(context,engine,url)}.get() }.getOrNull()
    fun cancelComparisonAsync(context:Context,id:String){
        writer.execute {runCatching{database(context).delete("comparison_pending","id = ?",arrayOf(id))}}
    }
    fun cancelComparison(context:Context,id:String,promise:Promise){
        writer.execute {
            runCatching{database(context).delete("comparison_pending","id = ?",arrayOf(id))}
            promise.resolve(null)
        }
    }
    /** The worker is not the database writer. Take a single lease atomically across processes. */
    fun claimComparison(context:Context,engine:String,sessionAt:Long):String? = runCatching {
        writer.submit<String?> {
            val d=database(context)
            d.beginTransactionNonExclusive()
            try {
                prune(d)
                var result:String?=null
                d.rawQuery("SELECT id,created,wall,iv,encrypted FROM comparison_pending WHERE engine=? AND created<=?",arrayOf(engine,sessionAt.toString())).use{c->
                    if(c.moveToFirst()){
                        val id=c.getString(0);val created=c.getLong(1);val wall=c.getLong(2)
                        d.delete("comparison_pending","id = ?",arrayOf(id))
                        result=runCatching {
                            val cipher=Cipher.getInstance("AES/GCM/NoPadding")
                            cipher.init(Cipher.DECRYPT_MODE,key(false)?:error("Missing key"),GCMParameterSpec(128,c.getBlob(3)))
                            cipher.updateAAD(aad(id,engine,created,wall))
                            cipher.doFinal(c.getBlob(4)).toString(Charsets.UTF_8)
                        }.getOrNull()
                    }
                }
                d.setTransactionSuccessful()
                result
            }finally{d.endTransaction()}
        }.get()
    }.getOrNull()
    private fun epoch(d:SQLiteDatabase):Long = d.rawQuery("SELECT epoch FROM comparison_epoch WHERE id=1",null).use{c->check(c.moveToFirst());c.getLong(0)}
    // All reads run through the local writer, including across isolated engine processes.
    fun comparisonEpoch(context:Context):Long? = runCatching { writer.submit<Long>{epoch(database(context))}.get() }.getOrNull()
    fun readComparisonEpoch(context:Context,callback:(Long?)->Unit){
        writer.execute {callback(runCatching{epoch(database(context))}.getOrNull())}
    }
    fun resetComparison(context:Context,promise:Promise){
        writer.execute {
            try {
                val d=database(context)
                d.beginTransactionNonExclusive()
                try {
                    d.execSQL("UPDATE comparison_epoch SET epoch=epoch+1 WHERE id=1")
                    d.delete("comparison",null,null)
                    d.delete("comparison_live",null,null)
                    // Daily phone bytes, manual server entries, pending handoff and subscriptions remain intact.
                    d.setTransactionSuccessful()
                } finally {d.endTransaction()}
                promise.resolve(true)
            } catch(_:Exception){promise.reject("E_COMPARISON_RESET","Could not reset automatic comparison.")}
        }
    }
    fun writeComparison(context:Context,engine:String,b:DailyComparisonAccumulator.Bucket,generation:Long){
        writer.execute {
            runCatching {
                val d=database(context)
                if(b.day<oldest()||b.day>today())return@runCatching
                d.beginTransactionNonExclusive()
                try {
                    // Reject stale queued samples from before a reset, even in another process.
                    if(epoch(d)!=generation)return@runCatching
                    d.execSQL("INSERT OR IGNORE INTO comparison VALUES(?,?,0,0,0,0)",arrayOf(b.day,engine))
                    d.execSQL("UPDATE comparison SET phone=phone+?,server=server+?,intervals=intervals+?,gaps=gaps+? WHERE day=? AND engine=?",arrayOf(b.phone,b.server,b.intervals,b.gaps,b.day,engine))
                    prune(d)
                    d.setTransactionSuccessful()
                }finally{d.endTransaction()}
            }.onFailure {android.util.Log.w("AvaTrafficHistory","Comparison write unavailable")}
        }
    }
    fun writeLive(context:Context,engine:String,s:LiveTrafficSnapshot,generation:Long){
        writer.execute {
            runCatching {
                val d=database(context)
                d.beginTransactionNonExclusive()
                try {
                    if(epoch(d)!=generation)return@runCatching
                    d.execSQL("INSERT OR REPLACE INTO comparison_live VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                        arrayOf<Any>(engine,s.status,s.phoneAt,s.serverAt,s.duration,s.up,s.down,s.matchedPhone,s.matchedServer,s.intervals,s.gaps,s.localGaps))
                    d.setTransactionSuccessful()
                }finally{d.endTransaction()}
            }.onFailure {android.util.Log.w("AvaTrafficHistory","Live snapshot unavailable")}
        }
    }
    fun liveReport(context:Context,engine:String,promise:Promise){
        if(engine !in engines){promise.resolve(null);return}
        writer.execute {
            try {
                val fields=listOf("phoneAt","serverAt","duration","up","down","matchedPhone","matchedServer","intervals","gaps","localGaps")
                val d=database(context)
                d.rawQuery("SELECT status,phoneAt,serverAt,duration,up,down,matchedPhone,matchedServer,intervals,gaps,localGaps FROM comparison_live WHERE engine=?",arrayOf(engine)).use{c->
                    if(!c.moveToFirst())promise.resolve(null)
                    else promise.resolve(Arguments.createMap().apply{
                        putString("status",c.getString(0))
                        fields.forEachIndexed{i,name->putDouble(name,c.getLong(i+1).toDouble())}
                    })
                }
            }catch(_:Exception){promise.reject("E_HISTORY_READ","Live history is unavailable.")}
        }
    }
    fun comparisonReport(context:Context,from:String,to:String,promise:Promise){
        if(!validRange(from,to)){promise.reject("E_HISTORY_RANGE","Choose an inclusive date range in the last 60 days.");return}
        writer.execute {
            try {
                val d=database(context);prune(d)
                val result=Arguments.createArray()
                d.rawQuery("SELECT day,SUM(phone),SUM(server),SUM(intervals),SUM(gaps) FROM comparison WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day",arrayOf(from,to)).use{c->
                    while(c.moveToNext())result.pushMap(Arguments.createMap().apply{
                        putString("day",c.getString(0));putDouble("phone",c.getLong(1).toDouble());putDouble("server",c.getLong(2).toDouble())
                        putDouble("intervals",c.getLong(3).toDouble());putDouble("gaps",c.getLong(4).toDouble())
                    })
                }
                promise.resolve(result)
            }catch(_:Exception){promise.reject("E_HISTORY_READ","Comparison history is unavailable.")}
        }
    }
    /** User-provided totals stay independent of all native/automatic counters.
     * A whole range is looked up exactly; overlapping range entries are never summed.
     */
    fun manualReport(context:Context,from:String,to:String,promise:Promise){
        if(!validRange(from,to)){promise.reject("E_HISTORY_RANGE","Choose an inclusive date range in the last 60 days.");return}
        writer.execute {
            try {
                val d=database(context);prune(d)
                val result=Arguments.createArray()
                d.rawQuery("SELECT from_day,to_day,server,same_scope FROM manual_server WHERE (from_day=to_day AND from_day BETWEEN ? AND ?) OR (from_day=? AND to_day=?) ORDER BY from_day,to_day",arrayOf(from,to,from,to)).use{c->
                    while(c.moveToNext())result.pushMap(Arguments.createMap().apply{
                        putString("from",c.getString(0));putString("to",c.getString(1))
                        putDouble("server",c.getLong(2).toDouble());putBoolean("sameScope",c.getInt(3)==1)
                    })
                }
                promise.resolve(result)
            }catch(_:Exception){promise.reject("E_MANUAL_READ","Manual usage is unavailable.")}
        }
    }
    fun saveManual(context:Context,from:String,to:String,server:Double,sameScope:Boolean,promise:Promise){
        if(!validRange(from,to)||!server.isFinite()||server<0||server>9007199254740991.0||server!=server.toLong().toDouble()){
            promise.reject("E_MANUAL_INPUT","Choose a valid date range and nonnegative whole bytes.");return
        }
        writer.execute {
            try {
                if(!validRange(from,to)){promise.reject("E_HISTORY_RANGE","Date range has expired.");return@execute}
                val d=database(context);prune(d)
                d.execSQL("INSERT OR REPLACE INTO manual_server VALUES(?,?,?,?)",arrayOf<Any>(from,to,server.toLong(),if(sameScope)1 else 0))
                promise.resolve(null)
            }catch(_:Exception){promise.reject("E_MANUAL_WRITE","Could not save manual usage.")}
        }
    }
    fun deleteManual(context:Context,from:String,to:String,promise:Promise){
        if(!validRange(from,to)){promise.reject("E_HISTORY_RANGE","Choose an inclusive date range in the last 60 days.");return}
        writer.execute {
            try{
                val d=database(context);prune(d)
                d.delete("manual_server","from_day=? AND to_day=?",arrayOf(from,to));promise.resolve(null)
            }catch(_:Exception){promise.reject("E_MANUAL_WRITE","Could not remove manual usage.")}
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
    @ReactMethod fun prepareComparison(engine:String,url:String,promise:Promise)=AvaTrafficHistory.prepareComparison(context,engine,url,promise)
    @ReactMethod fun cancelComparison(id:String,promise:Promise)=AvaTrafficHistory.cancelComparison(context,id,promise)
    @ReactMethod fun resetComparison(promise:Promise)=AvaTrafficHistory.resetComparison(context,promise)
    @ReactMethod fun comparisonReport(from:String,to:String,promise:Promise)=AvaTrafficHistory.comparisonReport(context,from,to,promise)
    @ReactMethod fun liveReport(engine:String,promise:Promise)=AvaTrafficHistory.liveReport(context,engine,promise)
    @ReactMethod fun manualReport(from:String,to:String,promise:Promise)=AvaTrafficHistory.manualReport(context,from,to,promise)
    @ReactMethod fun saveManual(from:String,to:String,server:Double,sameScope:Boolean,promise:Promise)=AvaTrafficHistory.saveManual(context,from,to,server,sameScope,promise)
    @ReactMethod fun deleteManual(from:String,to:String,promise:Promise)=AvaTrafficHistory.deleteManual(context,from,to,promise)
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
