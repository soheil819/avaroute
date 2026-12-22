package com.avatun.mobile

/** Per-engine checkpoint; sessions and raw counters are never stored on disk. */
internal class DailyTrafficAccumulator {
    data class Bucket(val day:String,val up:Long,val down:Long,val samples:Long,val gaps:Long)
    private data class Point(val session:String,val at:Long,val up:Long,val down:Long)
    private var last:Point?=null
    private var pending:Bucket?=null
    private var lastFlush=0L

    fun sample(session:String,at:Long,day:String,up:Long,down:Long,force:Boolean=false):List<Bucket> {
        if(session.isBlank()||at<0||up<0||down<0)return emptyList()
        val out=mutableListOf<Bucket>()
        val old=last
        if(old!=null&&old.session==session&&at<=old.at)return if(force)flush() else emptyList()
        val same=old!=null&&old.session==session
        val valid=same&&up>=old!!.up&&down>=old.down
        val du=if(valid)up-old!!.up else 0
        val dd=if(valid)down-old!!.down else 0
        val gap=if(old!=null&&!valid)1L else 0L
        if(pending?.day!=day){pending?.let(out::add);pending=null}
        val row=pending?:Bucket(day,0,0,0,0)
        // Avoid wrapping a Long if an invalid counter jumps beyond representable totals.
        if(du>Long.MAX_VALUE-row.up||dd>Long.MAX_VALUE-row.down){out.add(row);pending=Bucket(day,0,0,1,1)}
        else pending=Bucket(day,row.up+du,row.down+dd,row.samples+1,row.gaps+gap)
        last=Point(session,at,up,down)
        if(force||old==null||old.session!=session||at-lastFlush>=10_000){out.addAll(flush());lastFlush=at}
        return out
    }
    fun flush():List<Bucket> = listOfNotNull(pending).also{pending=null}
}
