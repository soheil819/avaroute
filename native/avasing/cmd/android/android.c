//go:build android

// SPDX-License-Identifier: GPL-3.0-or-later
#include <jni.h>
#include "_cgo_export.h"
#define API(fn) Java_com_avatun_mobile_AvaSingNative_##fn
JNIEXPORT jstring JNICALL API(nativeVersion)(JNIEnv *e,jobject o) {
#ifdef AVA_NAIVE
 return (*e)->NewStringUTF(e,"avasing/1.14.11-mieru/3.41.0-trusttunnel/0.3.3-sq-sudoku/1.19.36-wstunnel/11.1.0-naive");
#else
 return (*e)->NewStringUTF(e,"avasing/1.14.11-mieru/3.41.0-trusttunnel/0.3.3-sq-sudoku/1.19.36-wstunnel/11.1.0");
#endif
}
JNIEXPORT jlong JNICALL API(nativeStart)(JNIEnv *e,jobject o,jbyteArray data,jstring path,jint port,jstring user,jstring pass){
    jsize n=(*e)->GetArrayLength(e,data);
    if(n<1||n>32768)return -1;
    jbyte *buf=(*e)->GetByteArrayElements(e,data,0);
    const char *p=(*e)->GetStringUTFChars(e,path,0),*u=(*e)->GetStringUTFChars(e,user,0),*s=(*e)->GetStringUTFChars(e,pass,0);
    jlong result=-1;
    if(buf&&p&&u&&s)result=AvaSingStart(buf,n,(char*)p,port,(char*)u,(char*)s);
    if(buf)(*e)->ReleaseByteArrayElements(e,data,buf,JNI_ABORT);
    if(p)(*e)->ReleaseStringUTFChars(e,path,p);if(u)(*e)->ReleaseStringUTFChars(e,user,u);if(s)(*e)->ReleaseStringUTFChars(e,pass,s);
    return result;
}
JNIEXPORT void JNICALL API(nativeStop)(JNIEnv *e,jobject o,jlong id){AvaSingStop(id);}
