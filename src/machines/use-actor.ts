import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createActor, type ActorOptions, type AnyStateMachine, type SnapshotFrom } from "xstate";

// One running actor per component; renders read its snapshot, so a send is visible to the very next read.
export function useMachineActor<Machine extends AnyStateMachine>(machine: () => Machine, options?: ActorOptions<Machine>) {
  const [actor] = useState(() => createActor(machine(), options).start());
  useEffect(() => () => { actor.stop(); }, [actor]);
  const subscribe = useCallback((listener: () => void) => {
    const subscription = actor.subscribe(listener);
    return () => subscription.unsubscribe();
  }, [actor]);
  const snapshot: SnapshotFrom<Machine> = useSyncExternalStore(subscribe, () => actor.getSnapshot());
  return [snapshot, actor] as const;
}
