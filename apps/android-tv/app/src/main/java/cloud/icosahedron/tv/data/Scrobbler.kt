package cloud.icosahedron.tv.data

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Where a play goes: Navidrome (its own play count), and through the sync server to Last.fm and ListenBrainz
 * when those are connected with "Scrobble" on. A finished play is written to disk first and sent from there,
 * with the time the song *started* (what Last.fm and ListenBrainz expect), so a play made offline (cached
 * songs) or while the server was down is not lost but sent when the connection is back.
 */
object Scrobbler {
    /** The sync server's "Scrobble" switches, mirrored here because the player must not wait on the settings pages. */
    @Volatile var lastfm = false
    @Volatile var listenbrainz = false

    private class Item(
        val id: String, val title: String, val artist: String, val album: String, val duration: Int, val timeSec: Long,
        var navidromeDone: Boolean, val needsLastfm: Boolean, var lastfmDone: Boolean, val needsLb: Boolean, var lbDone: Boolean,
    ) {
        val done get() = navidromeDone && (!needsLastfm || lastfmDone) && (!needsLb || lbDone)
        fun toJson() = JSONObject().put("id", id).put("title", title).put("artist", artist).put("album", album)
            .put("duration", duration).put("time", timeSec).put("nd", navidromeDone)
            .put("fm", needsLastfm).put("fmd", lastfmDone).put("lb", needsLb).put("lbd", lbDone)
        fun track() = JSONObject().put("title", title).put("artist", artist).put("album", album).put("duration", duration)
        fun body() = JSONObject().put("track", track()).put("timestamp", timeSec)
    }

    private const val MAX_ITEMS = 500
    private const val MAX_AGE_SEC = 14L * 24 * 3600

    private var file: File? = null
    private val items = ArrayList<Item>()
    private val flushLock = Mutex()

    @Synchronized fun init(dir: File) {
        if (file != null) return
        file = File(dir, "scrobble-queue.json")
        try {
            val a = JSONArray(file!!.readText())
            for (i in 0 until a.length()) {
                val o = a.getJSONObject(i)
                items.add(Item(o.getString("id"), o.getString("title"), o.getString("artist"), o.optString("album"), o.optInt("duration"),
                    o.getLong("time"), o.optBoolean("nd"), o.optBoolean("fm"), o.optBoolean("fmd"), o.optBoolean("lb"), o.optBoolean("lbd")))
            }
        } catch (_: Exception) { /* no queue yet */ }
    }

    private fun save() {
        val f = file ?: return
        try {
            val tmp = File(f.path + ".tmp")
            tmp.writeText(JSONArray(items.map { it.toJson() }).toString())
            tmp.renameTo(f)
        } catch (_: Exception) { /* best effort */ }
    }

    /** The connections' switches from the sync server (a connection made earlier, or on another device, counts from the first play). */
    suspend fun load(c: SubsonicClient) {
        val (fs, fb) = c.engine("GET", "/lastfm/connection")
        if (fs == 200) lastfm = try { JSONObject(fb).optBoolean("scrobbleEnabled") } catch (_: Exception) { false }
        val (ls, lb) = c.engine("GET", "/listenbrainz/connection")
        if (ls == 200) listenbrainz = try { JSONObject(lb).optBoolean("scrobbleEnabled") } catch (_: Exception) { false }
    }

    /** The user name of a connection, or null when that service is not connected (or the server cannot be reached). */
    class Connection(val username: String, val scrobble: Boolean)

    private suspend fun connection(c: SubsonicClient, service: String): Connection? {
        val (st, body) = c.engine("GET", "/$service/connection")
        if (st != 200) return null
        val o = try { JSONObject(body) } catch (_: Exception) { return null }
        val name = o.optString("username")
        return if (name.isNotEmpty()) Connection(name, o.optBoolean("scrobbleEnabled")) else null
    }

    suspend fun lastfmConnection(c: SubsonicClient) = connection(c, "lastfm")
    suspend fun listenbrainzConnection(c: SubsonicClient) = connection(c, "listenbrainz")

    /** The "Scrobble" switch of a connection, kept on the server so every device of the account follows it. */
    suspend fun setScrobbling(service: String, on: Boolean, c: SubsonicClient) {
        c.engine("PUT", "/$service/toggles", JSONObject().put("scrobbleEnabled", on))
        if (service == "lastfm") lastfm = on else listenbrainz = on
    }

    /** "Now playing", best effort: it is only meaningful right now, so it is not queued. */
    suspend fun nowPlaying(t: Track, c: SubsonicClient) {
        try { c.scrobble(t.id, false) } catch (_: Exception) { }
        val track = JSONObject().put("title", t.title).put("artist", t.artist).put("album", t.album ?: "").put("duration", t.duration)
        if (lastfm) c.engine("POST", "/lastfm/nowplaying", JSONObject().put("track", track))
        if (listenbrainz) c.engine("POST", "/listenbrainz/nowplaying", JSONObject().put("track", track))
    }

    /** A play that counts: kept on disk, then sent. [startedSec] is when the song started (Unix seconds). */
    suspend fun played(t: Track, startedSec: Long, c: SubsonicClient) {
        synchronized(this) {
            items.add(Item(t.id, t.title, t.artist, t.album ?: "", t.duration, startedSec, false, lastfm, false, listenbrainz, false))
            while (items.size > MAX_ITEMS) items.removeAt(0)
            save()
        }
        flush(c)
    }

    /** Sends what is pending; whatever fails stays for the next attempt. */
    suspend fun flush(c: SubsonicClient) {
        if (!flushLock.tryLock()) return
        try {
            val snapshot = synchronized(this) { items.toList() }
            val now = System.currentTimeMillis() / 1000
            for (p in snapshot) {
                if (!p.navidromeDone) {
                    try { c.scrobble(p.id, true, p.timeSec * 1000); p.navidromeDone = true } catch (_: Exception) { }
                }
                if (p.needsLastfm && !p.lastfmDone) p.lastfmDone = delivered(c.engine("POST", "/lastfm/scrobble", p.body()).first)
                if (p.needsLb && !p.lbDone) p.lbDone = delivered(c.engine("POST", "/listenbrainz/scrobble", p.body()).first)
                synchronized(this) {
                    // too old to still be worth sending (e.g. a song that Navidrome no longer has)
                    if (p.done || now - p.timeSec > MAX_AGE_SEC) items.remove(p)
                    save()
                }
            }
        } finally { flushLock.unlock() }
    }

    /** Done when the server took it, or refused it for good (a 4xx other than "try later"): that one would only fail again. */
    private fun delivered(status: Int) = status in 200..299 || (status in 400..499 && status != 408 && status != 429)
}
