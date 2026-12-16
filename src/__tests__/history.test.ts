import { beforeEach, describe, expect, it } from 'vitest';
import { createStarterSnapshot, useDirectorStore } from '../state/store';

describe('Undo / Redo History & Exact Object Copy / Paste', () => {
  beforeEach(() => {
    const fresh = createStarterSnapshot();
    useDirectorStore.setState({
      ...fresh,
      selected: null,
      undoPast: [],
      undoFuture: [],
      undoBatchActive: false,
      undoBatchPushed: false,
      lastUndoCoalesceKey: null,
      lastUndoTimestamp: 0,
      clipboard: null,
    });
  });

  it('undoes and redoes spawning extra actors and lights cleanly', () => {
    const store = useDirectorStore.getState();
    expect(useDirectorStore.getState().actors).toHaveLength(2);
    expect(useDirectorStore.getState().lights).toHaveLength(2);

    store.spawnActor();
    expect(useDirectorStore.getState().actors).toHaveLength(3);

    store.spawnLight('practical_bulb');
    expect(useDirectorStore.getState().lights).toHaveLength(3);

    // Undo light spawn
    useDirectorStore.getState().undo();
    expect(useDirectorStore.getState().lights).toHaveLength(2);
    expect(useDirectorStore.getState().actors).toHaveLength(3);

    // Undo actor spawn
    useDirectorStore.getState().undo();
    expect(useDirectorStore.getState().actors).toHaveLength(2);

    // Redo actor spawn
    useDirectorStore.getState().redo();
    expect(useDirectorStore.getState().actors).toHaveLength(3);
  });

  it('coalesces continuous drag / rotation updates into a single undo step', () => {
    useDirectorStore.getState().spawnProp('bookshelf');
    const shelf = useDirectorStore.getState().props.find((p) => p.kind === 'bookshelf')!;
    const origRot = shelf.rotationY;
    const origX = shelf.position.x;

    // Simulate a 20-frame pointer drag + rotation inside a single undo batch
    useDirectorStore.getState().beginUndoBatch();
    for (let i = 1; i <= 20; i++) {
      useDirectorStore.getState().updateProp(shelf.id, {
        rotationY: origRot + i * 0.08,
        position: { x: origX + i * 0.1, y: 0, z: shelf.position.z },
      });
    }
    useDirectorStore.getState().endUndoBatch();

    const moved = useDirectorStore.getState().props.find((p) => p.id === shelf.id)!;
    expect(moved.rotationY).toBeCloseTo(origRot + 1.6, 2);

    // ONE Cmd+Z restores exact original rotation & position
    useDirectorStore.getState().undo();
    const restored = useDirectorStore.getState().props.find((p) => p.id === shelf.id)!;
    expect(restored.rotationY).toBeCloseTo(origRot, 4);
    expect(restored.position.x).toBeCloseTo(origX, 4);
  });

  it('copies and pastes a bookshelf as an exact twin (same seed, rotation, scale) lined up beside it', () => {
    useDirectorStore.getState().spawnProp('bookshelf');
    const shelf = useDirectorStore.getState().props.find((p) => p.kind === 'bookshelf')!;
    useDirectorStore.getState().updateProp(shelf.id, {
      rotationY: Math.PI / 2,
      scale: 1.35,
      position: { x: -4, y: 0, z: -2 },
    });
    const configured = useDirectorStore.getState().props.find((p) => p.id === shelf.id)!;

    useDirectorStore.getState().setSelected({ kind: 'prop', id: configured.id });
    useDirectorStore.getState().copySelected();
    useDirectorStore.getState().pasteClipboard();

    const shelves = useDirectorStore.getState().props.filter((p) => p.kind === 'bookshelf');
    expect(shelves).toHaveLength(2);
    const twin = shelves[1];
    expect(twin.seed).toBe(configured.seed);
    expect(twin.rotationY).toBeCloseTo(configured.rotationY, 5);
    expect(twin.scale).toBeCloseTo(configured.scale, 5);
    expect(useDirectorStore.getState().selected).toEqual({ kind: 'prop', id: twin.id });

    // Second paste cascades further so copies don't stack on top of each other
    useDirectorStore.getState().pasteClipboard();
    const shelves3 = useDirectorStore.getState().props.filter((p) => p.kind === 'bookshelf');
    expect(shelves3).toHaveLength(3);
    const d1 = Math.hypot(
      shelves3[1].position.x - configured.position.x,
      shelves3[1].position.z - configured.position.z
    );
    const d2 = Math.hypot(
      shelves3[2].position.x - configured.position.x,
      shelves3[2].position.z - configured.position.z
    );
    expect(d2).toBeGreaterThan(d1);

    // Cmd+Z cleanly removes the pasted copy
    useDirectorStore.getState().undo();
    expect(useDirectorStore.getState().props.filter((p) => p.kind === 'bookshelf')).toHaveLength(2);
  });

  it('copies and pastes actors and lights preserving pose, color, intensity, and height', () => {
    const actorB = useDirectorStore.getState().actors[1];
    useDirectorStore.getState().setSelected({ kind: 'actor', id: actorB.id });
    useDirectorStore.getState().copySelected();
    useDirectorStore.getState().pasteClipboard();
    const pastedActor = useDirectorStore.getState().actors[2];
    expect(pastedActor.pose).toBe(actorB.pose);
    expect(pastedActor.color).toBe(actorB.color);
    expect(pastedActor.rotationY).toBeCloseTo(actorB.rotationY, 5);

    const lamp = useDirectorStore.getState().lights.find((l) => l.kind === 'floor_lamp')!;
    useDirectorStore.getState().setSelected({ kind: 'light', id: lamp.id });
    useDirectorStore.getState().copySelected();
    useDirectorStore.getState().pasteClipboard();
    const lamps = useDirectorStore.getState().lights.filter((l) => l.kind === 'floor_lamp');
    expect(lamps).toHaveLength(2);
    expect(lamps[1].intensity).toBe(lamp.intensity);
    expect(lamps[1].position.y).toBe(lamp.position.y);
  });
});
