package com.avatun.mobile

/** Only consecutive, valid observations from a single live engine session are comparable. */
internal class DailyComparisonAccumulator {
    data class Point(val day:String,val at:Long,val up:Long,val down:Long,val server:Long)
    data class Bucket(val day:String,val phone:Long,val server:Long,val intervals:Long,val gaps:Long)
    private var baseline:Point?=null
    fun sample(point:Point):Bucket? {
        val prior=baseline
        baseline=point
        if(prior==null)return null
        if(point.day!=prior.day || point.at<=prior.at || point.at-prior.at>150_000 ||
            point.up<prior.up || point.down<prior.down || point.server<prior.server)
            return Bucket(point.day,0,0,0,1)
        val du=point.up-prior.up
        val dd=point.down-prior.down
        if(du>Long.MAX_VALUE-dd)return Bucket(point.day,0,0,0,1)
        return Bucket(point.day,du+dd,point.server-prior.server,1,0)
    }
    fun gap(day:String):Bucket {
        baseline=null
        return Bucket(day,0,0,0,1)
    }
}
