import { createHash } from 'node:crypto'
import { AttachmentStore, AttachmentError } from '@deepseek-ai/dsh-attachment'

// Rust 已核对图片并去重落盘。DSH 只需要本轮进程中的字节和尺寸。
function dimensions(data) {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  for (let i = 2; i + 9 <= bytes.length && bytes[i] === 255;) {
    while (bytes[i] === 255) i++
    const marker = bytes[i++]
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { height: bytes.readUInt16BE(i + 3), width: bytes.readUInt16BE(i + 5) }
    }
    const length = bytes.readUInt16BE(i)
    if (length < 2 || marker === 0xda) break
    i += length
  }
  throw new AttachmentError('Invalid image', 'INVALID_IMAGE')
}

export default class AioAttachments extends AttachmentStore {
  imageLimits = {
    mediaTypes: ['image/jpeg'], maxImageBytes: 768 * 1024, maxImageDimension: 2048,
    maxImagePixels: 2048 ** 2, maxImagesPerMessage: 8, maxMessageImageBytes: 8 * 768 * 1024,
  }
  images = new Map()

  async validateImage({ data }) {
    const { width, height } = dimensions(data)
    if (!width || !height || Math.max(width, height) > this.imageLimits.maxImageDimension ||
        data.length > this.imageLimits.maxImageBytes) {
      throw new AttachmentError('Invalid image size', 'IMAGE_TOO_LARGE')
    }
  }

  async saveImage({ data, mediaType }) {
    const attachmentId = 'sha256:' + createHash('sha256').update(data).digest('hex')
    this.images.set(attachmentId, data)
    return { attachmentId, mediaType, bytes: data.length, ...dimensions(data) }
  }

  async readImage(ref, signal) {
    signal?.throwIfAborted()
    const data = this.images.get(ref.attachmentId)
    if (!data) throw new AttachmentError('Missing image', 'ATTACHMENT_NOT_FOUND')
    return { ref, data }
  }

  async readImageRequest(ref, _target, signal) {
    const { data } = await this.readImage(ref, signal)
    return {
      attachment: ref, variantId: ref.attachmentId, data, mediaType: ref.mediaType,
      bytes: ref.bytes, width: ref.width, height: ref.height, depth: 'uchar', space: 'srgb', hasAlpha: false,
    }
  }
}
