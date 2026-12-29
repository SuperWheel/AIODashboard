package com.aiolist.mobile

// 安卓的 JSONObject 接受单引号等非标准输入，重新序列化还可能损失大整数精度。
// 只定位最外层开关的值，保留其余内容的原始文本。
internal class AgendaInfo(
    private val raw: String, private val range: IntRange?, private val close: Int, private val empty: Boolean
) {
    val on = range != null && raw.substring(range) == "true"

    fun changed(on: Boolean): String {
        if (range != null) return raw.replaceRange(range, on.toString())
        val comma = if (empty) "" else ","
        return raw.replaceRange(close, close, comma + "\"need_alarm\":" + on)
    }
}

internal fun agendaInfo(raw: String): AgendaInfo? = try {
    AgendaReader(raw).read()
} catch (_: IllegalArgumentException) {
    null
}

private class AgendaReader(private val raw: String) {
    private var at = 0
    private var flag: IntRange? = null
    private var close = 0
    private var empty = false

    fun read(): AgendaInfo {
        require(take('{'))
        members(0)
        space()
        require(at == raw.length)
        return AgendaInfo(raw, flag, close, empty)
    }

    private fun space() {
        while (at < raw.length && raw[at] in " \t\r\n") at++
    }

    private fun take(c: Char): Boolean {
        space()
        if (raw.getOrNull(at) != c) return false
        at++
        return true
    }

    private fun members(depth: Int) {
        if (take('}')) {
            if (depth == 0) empty = true
        } else {
            do {
                space()
                val key = string()
                require(take(':'))
                space()
                val start = at
                value(depth + 1)
                if (depth == 0 && key == "need_alarm") {
                    require(flag == null)
                    flag = start until at
                }
            } while (take(','))
            require(take('}'))
        }
        if (depth == 0) close = at - 1
    }

    private fun value(depth: Int) {
        require(depth <= 128)
        when {
            take('{') -> members(depth)
            take('[') -> if (!take(']')) {
                do { value(depth + 1) } while (take(','))
                require(take(']'))
            }
            raw.getOrNull(at) == '"' -> string()
            else -> at = requireNotNull(literal.matchAt(raw, at)).range.last + 1
        }
    }

    private fun string(): String = buildString {
        require(take('"'))
        while (true) {
            val c = requireNotNull(raw.getOrNull(at++))
            require(c >= ' ')
            when (c) {
                '"' -> break
                '\\' -> {
                    val escape = requireNotNull(raw.getOrNull(at++))
                    if (escape == 'u') {
                        require(at + 4 <= raw.length)
                        val hex = raw.substring(at, at + 4)
                        require(hex.all { it in "0123456789abcdefABCDEF" })
                        append(hex.toInt(16).toChar())
                        at += 4
                    } else {
                        require(escape in "\"\\/bfnrt")
                        // 短转义不可能出现在 need_alarm 中。
                        append('\u0000')
                    }
                }
                else -> append(c)
            }
        }
    }

    companion object {
        private val literal = Regex("""true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?""")
    }
}
