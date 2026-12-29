package com.aiolist.mobile

import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle
import java.util.UUID
import java.util.zip.CRC32

private const val VERSION = 2
private const val DAY = 86_400_000L
private val minute = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm")
    .withResolverStyle(ResolverStyle.STRICT)

internal fun reminderMillis(at: String, zone: ZoneId): Long {
    // atZone 在夏令时缺口内按缺口长度顺延，重复的时刻取第一次。
    return LocalDateTime.parse(at, minute).atZone(zone).toInstant().toEpochMilli()
}

private fun validLink(link: String) = link.startsWith("aiolist://") &&
    link.length > "aiolist://".length && link.none { it.isISOControl() }

internal data class Reminder(
    val key: String, val at: String, val title: String, val body: String, val link: String
) {
    fun validate() {
        require(key.isNotBlank() && key.none { it.isISOControl() } && validLink(link))
    }
}

internal data class AlarmChanges(val cancel: Set<String>, val schedule: Map<String, Long>)

internal class ReminderBook {
    private data class Missed(val time: Long, val title: String)
    private data class Ticket(val link: String, val time: Long)

    private val pending = mutableMapOf<String, Reminder>()
    private val finished = mutableMapOf<String, Long>()
    private val tickets = mutableMapOf<String, Ticket>()
    private val missed = mutableListOf<Missed>()
    private var opened: String? = null
    private var exact = false
    var showTitle = false
        private set
    val size get() = pending.size

    fun sync(
        items: List<Reminder>, show: Boolean, now: Long, zone: ZoneId, precise: Boolean = false
    ): AlarmChanges {
        val next = items.associateBy { it.key }
        require(next.size == items.size)
        val times = next.mapValues { (_, item) ->
            item.validate()
            reminderMillis(item.at, zone)
        }
        val cancel = collect(now, zone, precise).toMutableSet()
        val schedule = mutableMapOf<String, Long>()
        showTitle = show
        // core 只给未来项。刚到点的旧闹钟可能还在广播队列里。
        val due = pending.filterValues { reminderMillis(it.at, zone) <= now }.keys
        for ((key, old) in pending.toMap()) {
            if (key in due) continue
            if (next[key]?.at != old.at) {
                pending.remove(key)
                cancel.add(key)
            }
        }
        for ((key, item) in next) {
            if (key in finished || key in due) continue
            if (key !in pending) {
                val time = times.getValue(key)
                if (time <= now) continue
                schedule[key] = time
            }
            pending[key] = item
        }
        // 撤回精确权限会清掉原来的精确闹钟，不一定收到授权广播。
        if (exact != precise) {
            exact = precise
            for ((key, time) in times) {
                if (key in pending && key !in due) schedule[key] = time
            }
        }
        return AlarmChanges(cancel, schedule)
    }

    fun rebuild(now: Long, zone: ZoneId, precise: Boolean = false): AlarmChanges {
        val cancel = collect(now, zone, precise)
        exact = precise
        return AlarmChanges(cancel, pending.mapValues { reminderMillis(it.value.at, zone) })
    }

    private fun prune(now: Long) {
        finished.values.removeAll { now - it > 7 * DAY }
        tickets.values.removeAll { now - it.time > 7 * DAY }
    }

    fun collect(now: Long, zone: ZoneId, precise: Boolean = exact): Set<String> {
        prune(now)
        val grace = if (precise) 60_000L else 900_000L
        missed.removeAll { now - it.time > DAY }
        val cancel = mutableSetOf<String>()
        val iterator = pending.values.iterator()
        while (iterator.hasNext()) {
            val item = iterator.next()
            val time = reminderMillis(item.at, zone)
            if (now - time <= grace) continue
            if (now - time <= DAY) missed.add(Missed(time, item.title))
            finished[item.key] = now
            cancel.add(item.key)
            iterator.remove()
        }
        return cancel
    }

    fun takeMissed(now: Long): List<String> {
        val titles = missed.filter { now - it.time <= DAY }.sortedByDescending { it.time }.map { it.title }
        missed.clear()
        return titles
    }

    fun ready(key: String, now: Long, zone: ZoneId) = pending[key]?.takeIf {
        now - reminderMillis(it.at, zone) in 0L..DAY
    }

    fun posted(item: Reminder, now: Long): String {
        prune(now)
        check(pending.remove(item.key) == item)
        finished[item.key] = now
        // 业务编号可以猜到。通知只携带随机的一次性凭据，换清单后仍能点开。
        val ticket = UUID.randomUUID().toString()
        tickets[ticket] = Ticket(item.link, now)
        return ticket
    }

    fun open(ticket: String, now: Long): Boolean {
        prune(now)
        val link = tickets.remove(ticket)?.link ?: return false
        if (!validLink(link)) return false
        opened = link
        return true
    }

    fun takeOpened(): String? = opened.also { opened = null }

    fun save(file: File) {
        val buffer = ByteArrayOutputStream()
        DataOutputStream(buffer).use { out ->
            out.writeInt(VERSION)
            out.writeBoolean(showTitle)
            out.writeBoolean(exact)
            out.writeInt(pending.size)
            for (item in pending.values) {
                out.writeUTF(item.key)
                out.writeUTF(item.at)
                out.writeUTF(item.title)
                out.writeUTF(item.body)
                out.writeUTF(item.link)
            }
            out.writeInt(finished.size)
            for ((key, time) in finished) {
                out.writeUTF(key)
                out.writeLong(time)
            }
            out.writeInt(tickets.size)
            for ((ticket, value) in tickets) {
                out.writeUTF(ticket)
                out.writeUTF(value.link)
                out.writeLong(value.time)
            }
            out.writeInt(missed.size)
            for (entry in missed) {
                out.writeLong(entry.time)
                out.writeUTF(entry.title)
            }
            out.writeUTF(opened.orEmpty())
        }
        val bytes = buffer.toByteArray()
        val temp = File(file.parentFile, file.name + ".tmp")
        temp.outputStream().use { stream ->
            DataOutputStream(stream).apply {
                writeLong(CRC32().apply { update(bytes) }.value)
                write(bytes)
                flush()
            }
            stream.fd.sync()
        }
        Files.move(temp.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
    }

    companion object {
        fun read(file: File): ReminderBook {
            if (!file.isFile) return ReminderBook()
            val bytes = file.readBytes()
            return try {
                val input = DataInputStream(bytes.inputStream())
                require(input.readLong() == CRC32().apply { update(bytes, 8, bytes.size - 8) }.value)
                require(input.readInt() == VERSION)
                ReminderBook().apply {
                    showTitle = input.readBoolean()
                    exact = input.readBoolean()
                    repeat(input.readInt()) {
                        val item = Reminder(input.readUTF(), input.readUTF(), input.readUTF(),
                            input.readUTF(), input.readUTF())
                        item.validate()
                        LocalDateTime.parse(item.at, minute)
                        pending[item.key] = item
                    }
                    repeat(input.readInt()) { finished[input.readUTF()] = input.readLong() }
                    repeat(input.readInt()) { tickets[input.readUTF()] = Ticket(input.readUTF(), input.readLong()) }
                    repeat(input.readInt()) { missed.add(Missed(input.readLong(), input.readUTF())) }
                    opened = input.readUTF().takeIf(::validLink)
                    require(input.available() == 0)
                }
            } catch (_: Exception) {
                ReminderBook()
            }
        }
    }
}
