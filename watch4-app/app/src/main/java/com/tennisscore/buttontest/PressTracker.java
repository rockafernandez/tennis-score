package com.tennisscore.buttontest;

/** Tracks one physical press; only its matching, uncanceled release can score. */
final class PressTracker {
    static final long LONG_PRESS_MS = 500;
    private int key = -1;
    private long downTime;

    void down(int code, long time, int repeat, boolean canceled) {
        if (canceled) {
            clear();
        } else if (repeat == 0 && key == -1) {
            key = code;
            downTime = time;
        }
    }

    long up(int code, long time, long originalDownTime, boolean canceled) {
        if (code != key) return -1;
        long start = downTime;
        clear();
        if (canceled || originalDownTime != start || time < start) return -1;
        return time - start;
    }

    void clear() { key = -1; }
}
