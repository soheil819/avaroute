//go:build android

// SPDX-License-Identifier: MIT
#include <jni.h>
#include "_cgo_export.h"
#define API(fn) Java_com_avatun_mobile_AvaHysteriaNative_##fn
JNIEXPORT jstring JNICALL API(nativeVersion)(JNIEnv *e,jobject o) {return (*e)->NewStringUTF(e,"avahysteria/2.14.1");}
JNIEXPORT jlong JNICALL API(nativeStart)(JNIEnv *e,jobject o,jbyteArray data,jstring path,jint port,jstring user,jstring pass){
    jsize n=(*e)->GetArrayLength(e,data);
    if(n<1||n>32768)return -1;
    jbyte *buf=(*e)->GetByteArrayElements(e,data,0);
    const char *p=(*e)->GetStringUTFChars(e,path,0),*u=(*e)->GetStringUTFChars(e,user,0),*s=(*e)->GetStringUTFChars(e,pass,0);
    jlong result=-1;
    if(buf&&p&&u&&s)result=AvaHysteriaStart(buf,n,(char*)p,port,(char*)u,(char*)s);
    if(buf)(*e)->ReleaseByteArrayElements(e,data,buf,JNI_ABORT);
    if(p)(*e)->ReleaseStringUTFChars(e,path,p);if(u)(*e)->ReleaseStringUTFChars(e,user,u);if(s)(*e)->ReleaseStringUTFChars(e,pass,s);
    return result;
}
JNIEXPORT void JNICALL API(nativeStop)(JNIEnv *e,jobject o,jlong id){AvaHysteriaStop(id);}
