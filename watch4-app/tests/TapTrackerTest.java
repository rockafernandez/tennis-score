package com.tennisscore.buttontest;
public final class TapTrackerTest {
    static void eq(long a,long b) { if(a!=b) throw new AssertionError(a+" != "+b); }
    public static void main(String[] args) {
        TapTracker t=new TapTracker();
        int me=0, rival=0;
        for(long time:new long[]{1000,2000,3000}) {
            eq(0,t.tap(time)); eq(0,t.expire(time+349));
            eq(1,t.expire(time+350)); me++;
        }
        for(long time:new long[]{4000,5000}) {
            eq(0,t.tap(time)); eq(2,t.tap(time+120)); rival++;
            eq(0,t.expire(time+350));
        }
        eq(3,me); eq(2,rival);
        // Boundary and delayed timer: don't lose a late single or the next input.
        eq(0,t.tap(6000)); eq(1,t.tap(6350)); eq(350,t.remaining(6350));
        eq(1,t.expire(6700));
        // Triple press is a double plus a single.
        eq(0,t.tap(7000)); eq(2,t.tap(7100)); eq(0,t.tap(7200));
        eq(1,t.expire(7550));
        eq(0,t.tap(8000)); t.clear(); eq(0,t.expire(9000));
        System.out.println("PASS: singles, doubles, Me 3/Rival 2, boundary, delayed timer, triple press, cancellation");
    }
}
