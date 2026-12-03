import { useEffect, useState } from "react";

// Whole-document derivations (outline, counts) follow the text once typing pauses, not on every key.
// Switching to another document (new id) updates at once.
export function useSettled(value: string, id: string | undefined) {
  const [settled, setSettled] = useState({ id, value });
  if (settled.id !== id) setSettled({ id, value });
  useEffect(() => {
    if (value === settled.value) return;
    const timer = setTimeout(() => setSettled({ id, value }), value.length > 200_000 ? 600 : 150);
    return () => clearTimeout(timer);
  }, [id, value, settled]);
  return settled.id === id ? settled.value : value;
}
