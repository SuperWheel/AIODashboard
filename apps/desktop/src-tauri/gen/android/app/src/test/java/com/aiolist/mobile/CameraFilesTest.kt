package com.aiolist.mobile

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CameraFilesTest {
    @get:Rule val folder = TemporaryFolder()
    private val delayed = mutableListOf<() -> Unit>()
    private val files = CaptureCleanup { delayed.add(it) }
    private fun jpeg(n: Int) = folder.newFile("JPEG_20261229_012345_$n.jpg")

    @Test fun completedAndCancelled() {
        val cancelled = jpeg(1)
        files.returned(folder.root, cancelled.name, false)
        assertFalse(cancelled.exists())
        val done = jpeg(2)
        files.returned(folder.root, done.name, true)
        assertTrue(done.exists())
        files.processed(done.name)
        assertFalse(done.exists())
    }

    @Test fun abandonedAndInterruptedOnlyRemoveOwnedOriginals() {
        val stale = jpeg(3)
        val other = folder.newFile("holiday.jpg")
        files.sweep(folder.root)
        val later = jpeg(4)
        val abandoned = jpeg(5)
        files.returned(folder.root, abandoned.name, true)
        files.returned(folder.root, other.name, false)
        files.returned(folder.root, "../" + later.name, false)
        delayed.forEach { it() }
        assertFalse(stale.exists())
        assertFalse(abandoned.exists())
        assertTrue(other.exists())
        assertTrue(later.exists())
    }
}
