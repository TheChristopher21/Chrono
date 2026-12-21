import { useCallback, useEffect, useRef, useState } from 'react';

export default function usePointerReorder({ enabled, rootRef, onDrop }) {
    const drag = useRef(null);
    const [draggedId, setDraggedId] = useState(null);
    const [targetId, setTargetId] = useState(null);

    const resetDrag = useCallback(() => {
        drag.current = null;
        setDraggedId(null);
        setTargetId(null);
    }, []);

    useEffect(() => {
        if (!enabled) resetDrag();
    }, [enabled, resetDrag]);

    const targetAt = ({ clientX, clientY }) => {
        const target = document.elementFromPoint(clientX, clientY)?.closest('[data-reorder-target]');
        return target && rootRef.current?.contains(target) ? target.dataset.reorderTarget : null;
    };

    const finishDrag = (event, commit) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        const source = drag.current.id;
        resetDrag();
        if (commit) onDrop(source, targetAt(event));
    };

    const gripProps = id => ({
        onPointerDown: event => {
            if (!enabled || event.button !== 0 || drag.current) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id, pointerId: event.pointerId };
            setDraggedId(id);
        },
        onPointerMove: event => {
            if (drag.current?.pointerId === event.pointerId) setTargetId(targetAt(event));
        },
        onPointerUp: event => finishDrag(event, true),
        onPointerCancel: event => finishDrag(event, false),
        onLostPointerCapture: event => finishDrag(event, false),
    });

    return { draggedId, targetId, gripProps };
}
