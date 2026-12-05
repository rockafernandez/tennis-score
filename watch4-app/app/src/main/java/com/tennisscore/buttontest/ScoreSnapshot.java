package com.tennisscore.buttontest;

/** Twelve-byte score frame shared with watch4.js; no match data is stored here. */
final class ScoreSnapshot {
    final int phase, indicator, sets1, sets2, games1, games2, points1, points2;
    final boolean canUndo;
    private ScoreSnapshot(byte[] frame) {
        phase = u(frame[1]); canUndo = (frame[2] & 1) != 0; indicator = u(frame[3]);
        sets1 = u(frame[4]); sets2 = u(frame[5]); games1 = u(frame[6]); games2 = u(frame[7]);
        points1 = (u(frame[8]) << 8) | u(frame[9]);
        points2 = (u(frame[10]) << 8) | u(frame[11]);
    }
    private static int u(byte value) { return value & 255; }
    static ScoreSnapshot parse(byte[] bytes) {
        if (bytes == null || bytes.length != 12 || bytes[0] != 1 || u(bytes[1]) > 4
                || u(bytes[2]) > 1 || u(bytes[3]) > 2) return null;
        return new ScoreSnapshot(bytes);
    }
}
