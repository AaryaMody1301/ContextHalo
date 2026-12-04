function jpegSize(bytes) {
    let offset = 2;
    while (offset + 3 < bytes.length) {
        if (bytes[offset++] !== 0xff) return null;
        while (bytes[offset] === 0xff) offset++;
        const marker = bytes[offset++];
        if (marker === 0xda || marker === 0xd9) return null;
        if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
        if (offset + 2 > bytes.length) return null;
        const length = bytes.readUInt16BE(offset);
        if (length < 2 || offset + length > bytes.length) return null;
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
            if (length < 8) return null;
            return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) };
        }
        offset += length;
    }
    return null;
}

function boundedSize(size) {
    return size && size.width > 0 && size.height > 0 && size.width <= 4096 && size.height <= 4096 && size.width * size.height <= 8000000;
}

function validateScreenImage(data, nativeImage) {
    if (typeof data !== 'string' || !data.length || data.length > 20000000
        || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return false;
    const bytes = Buffer.from(data, 'base64');
    if (bytes.toString('base64') !== data || bytes.length < 4
        || !bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return false;
    // Inspect dimensions before native decoding can allocate a large bitmap.
    if (!boundedSize(jpegSize(bytes))) return false;
    try {
        const image = nativeImage.createFromBuffer(bytes);
        if (image.isEmpty()) return false;
        return Boolean(boundedSize(image.getSize()));
    } catch { return false; }
}

module.exports = { validateScreenImage };
