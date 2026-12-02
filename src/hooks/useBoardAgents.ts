import { useCallback, useRef, useState, type RefObject } from "react";
import {
  cancelDispatchJob,
  deleteAgentBinding,
  patchAgentBinding,
  retryDispatchJob,
  saveAgentBinding,
  writeAgentPref,
  type AgentStatusUpdate,
  type ConnectedAgent,
  type DispatchJob,
  type RegisteredBinding,
  type UpsertBindingInput,
} from "../lib/agentBridge";
import { bindAgentHttp, type ScopeSocketHandle } from "../lib/scopeSocket";

export function useBoardAgents(key: string, socketRef: RefObject<ScopeSocketHandle | null>) {
  const [agents, setAgents] = useState<ConnectedAgent[]>([]);
  const [bindings, setBindings] = useState<RegisteredBinding[]>([]);
  const [jobs, setJobs] = useState<DispatchJob[]>([]);
  const [agentError, setAgentError] = useState("");
  const [agentUpdates, setAgentUpdates] = useState<AgentStatusUpdate[]>([]);
  const agentsRef = useRef<ConnectedAgent[]>([]);
  agentsRef.current = agents;

  const appendUpdates = useCallback((updates: AgentStatusUpdate[]) => {
    if (!updates.length) return;
    setAgentUpdates((prev) => {
      const seen = new Set(prev.map((u) => u.id));
      const added = updates.filter((u) => u?.id && !seen.has(u.id));
      return added.length ? [...prev, ...added] : prev;
    });
  }, []);

  const boundAgent = agents.find((a) => a.boundBoardKey === key) ?? null;

  const bindAgent = useCallback(
    async (agentId: string | null) => {
      setAgentError("");
      try {
        const pref = agentId
          ? (() => {
              const chosen = agentsRef.current.find((a) => a.id === agentId);
              return chosen ? { cwd: chosen.cwd, name: chosen.name, label: chosen.label } : null;
            })()
          : null;
        writeAgentPref(key, pref);
        socketRef.current?.sendMeta(document.visibilityState !== "hidden", pref);
        const next = socketRef.current
          ? await socketRef.current.bindAgent(agentId)
          : await bindAgentHttp(key, agentId);
        setAgents(next);
      } catch (e) {
        setAgentError(e instanceof Error ? e.message : String(e));
      }
    },
    [key, socketRef],
  );

  const registerBinding = useCallback(async (input: UpsertBindingInput) => {
    setAgentError("");
    try {
      const { binding, bindings: next } = await saveAgentBinding(input);
      setBindings(next);
      return binding;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setAgentError(message);
      throw e;
    }
  }, []);

  const updateBinding = useCallback(async (id: string, patch: Partial<UpsertBindingInput>) => {
    setAgentError("");
    try {
      const { binding, bindings: next } = await patchAgentBinding(id, patch);
      setBindings(next);
      return binding;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setAgentError(message);
      throw e;
    }
  }, []);

  const removeBinding = useCallback(async (id: string) => {
    setAgentError("");
    try {
      const next = await deleteAgentBinding(id);
      setBindings(next);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setAgentError(message);
      throw e;
    }
  }, []);

  const retryJob = useCallback(async (id: string) => {
    setAgentError("");
    try {
      const next = await retryDispatchJob(id);
      setJobs(next);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setAgentError(message);
    }
  }, []);

  const cancelJob = useCallback(async (id: string) => {
    setAgentError("");
    try {
      const next = await cancelDispatchJob(id);
      setJobs(next);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setAgentError(message);
    }
  }, []);

  return {
    agents,
    setAgents,
    bindings,
    setBindings,
    jobs,
    setJobs,
    boundAgent,
    bindAgent,
    registerBinding,
    updateBinding,
    removeBinding,
    retryJob,
    cancelJob,
    agentError,
    agentUpdates,
    appendUpdates,
  };
}
