// Draw on the same bounded canvas that will be JPEG encoded. The guide is
// temporary. Only solid, committed rectangles become part of the image.
export function installMaskEditor(canvas, guide, signal) {
    const context = canvas.getContext('2d');
    const backup = document.createElement('canvas');
    let anchor = null;
    let pointer = null;
    const center = () => ({ x: canvas.width / 2, y: canvas.height / 2 });
    let cursor = center();
    const clamp = (value, max) => Math.min(max, Math.max(0, value));
    const point = event => {
        const bounds = canvas.getBoundingClientRect();
        return {
            x: clamp((event.clientX - bounds.left) / bounds.width * canvas.width, canvas.width),
            y: clamp((event.clientY - bounds.top) / bounds.height * canvas.height, canvas.height),
        };
    };
    const rectangle = end => {
        const start = anchor || end;
        const x = Math.floor(Math.min(start.x, end.x));
        const y = Math.floor(Math.min(start.y, end.y));
        return { x, y, width: Math.ceil(Math.max(start.x, end.x)) - x, height: Math.ceil(Math.max(start.y, end.y)) - y };
    };
    function show(end) {
        const { x, y, width, height } = rectangle(end);
        const sx = canvas.clientWidth / canvas.width, sy = canvas.clientHeight / canvas.height;
        Object.assign(guide.style, {
            left: canvas.offsetLeft + x * sx + 'px', top: canvas.offsetTop + y * sy + 'px',
            width: Math.max(3, width * sx) + 'px', height: Math.max(3, height * sy) + 'px',
        });
        guide.hidden = false;
    }
    function cancel() {
        anchor = pointer = null;
        guide.hidden = true;
    }
    function commit(end) {
        const { x, y, width, height } = rectangle(end);
        cancel();
        if (!width || !height) return;
        if (!backup.width) {
            backup.width = canvas.width;
            backup.height = canvas.height;
            backup.getContext('2d').drawImage(canvas, 0, 0);
        }
        context.fillStyle = '#000000';
        context.fillRect(x, y, width, height);
    }
    backup.width = 0;
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'Selected area. Drag to mask. With the keyboard, move with arrows and press Space at each corner. Shift moves faster.');
    canvas.addEventListener('pointerdown', event => {
        if (pointer !== null || event.button !== 0) return;
        pointer = event.pointerId;
        canvas.setPointerCapture(pointer);
        anchor = point(event);
        show(anchor);
    }, { signal });
    canvas.addEventListener('pointermove', event => {
        if (event.pointerId === pointer) show(point(event));
    }, { signal });
    canvas.addEventListener('pointerup', event => {
        if (event.pointerId === pointer) commit(point(event));
    }, { signal });
    canvas.addEventListener('lostpointercapture', cancel, { signal });
    canvas.addEventListener('blur', cancel, { signal });
    canvas.addEventListener('keydown', event => {
        const step = event.shiftKey ? 40 : 4;
        const offsets = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        if (pointer !== null || (!offsets[event.key] && event.key !== ' ')) return;
        event.preventDefault();
        if (event.key === ' ') {
            if (event.repeat) return;
            if (anchor) return commit(cursor);
            anchor = cursor;
        } else {
            const [dx, dy] = offsets[event.key];
            cursor = { x: clamp(cursor.x + dx, canvas.width), y: clamp(cursor.y + dy, canvas.height) };
        }
        show(cursor);
    }, { signal });
    signal.addEventListener('abort', () => { backup.width = backup.height = 0; }, { once: true });
    return () => {
        cancel();
        if (backup.width) context.drawImage(backup, 0, 0);
        cursor = center();
    };
}
