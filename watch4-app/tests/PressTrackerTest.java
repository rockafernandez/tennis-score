package com.tennisscore.buttontest;

public final class PressTrackerTest {
    private static void equal(long expected, long actual) {
        if (expected != actual) throw new AssertionError(expected + " != " + actual);
    }
    public static void main(String[] args) {
        PressTracker p = new PressTracker();
        int me = 0, rival = 0;
        long start = 1000;
        for (long duration : new long[]{120, 80, 499, 500, 780}) {
            p.down(4, start, 0, false);
            p.down(4, start, 1, false);
            long measured = p.up(4, start + duration, start, false);
            equal(duration, measured);
            if (measured >= PressTracker.LONG_PRESS_MS) rival++; else me++;
            equal(-1, p.up(4, start + duration, start, false));
            start += duration + 20;
        }
        equal(3, me); equal(2, rival);
        // Two separate rapid presses, canceled release, orphan/repeat-only events.
        for (long time : new long[]{5000, 5080}) {
            p.down(4, time, 0, false);
            equal(40, p.up(4, time + 40, time, false));
        }
        p.down(4, 6000, 0, false);
        equal(-1, p.up(4, 6800, 6000, true));
        equal(-1, p.up(4, 7000, 6900, false));
        p.down(4, 7100, 2, false);
        equal(-1, p.up(4, 7200, 7100, false));
        p.down(4, 7300, 0, false);
        p.clear();
        equal(-1, p.up(4, 7400, 7300, false));
        p.down(4, 7500, 0, false);
        equal(-1, p.up(4, 7600, 7400, false));
        p.down(4, 7700, 0, false);
        equal(-1, p.up(4, 7600, 7700, false));
        System.out.println("PASS: Me 3/Rival 2, 500 ms boundary, rapid presses, repeats, cancellation, duplicate/unmatched releases, lifecycle reset");
    }
}
