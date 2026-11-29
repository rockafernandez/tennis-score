package com.tennisscore.buttontest;

/** Groups completed inputs using a half-open 350 ms double-press window. */
final class TapTracker {
    static final long WINDOW_MS = 350;
    static final int NONE = 0, SINGLE = 1, DOUBLE = 2;
    private long first = -1;

    int tap(long now) {
        if (first < 0) { first = now; return NONE; }
        if (now - first < WINDOW_MS) { first = -1; return DOUBLE; }
        first = now; // The previous single expired; this tap starts the next group.
        return SINGLE;
    }

    int expire(long now) {
        if (first >= 0 && now - first >= WINDOW_MS) {
            first = -1;
            return SINGLE;
        }
        return NONE;
    }

    long remaining(long now) { return first < 0 ? -1 : Math.max(0, WINDOW_MS - (now - first)); }
    boolean pending() { return first >= 0; }
    void clear() { first = -1; }
}
