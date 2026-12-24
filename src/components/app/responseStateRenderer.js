export function addResponseState(host, response, metadata) {
    if (metadata?.uiEpoch !== undefined && metadata.uiEpoch !== host._uiSessionEpoch) return;
    const id = metadata?.requestId;
    if (id && host._responseRequestIndex.has(id)) return updateResponseState(host, response, metadata);

    const wasOnLatest = host.currentResponseIndex === host.responses.length - 1;
    const owner = id && Object.values(host._requestOwners || {}).find(request => request?.requestId === id);
    const canFollow = owner || host.shadowRoot?.querySelector('assistant-view')?.canFollowResponse?.() !== false;

    host.responses = [...host.responses, String(response || '')];
    (host._responseSources ||= []).push(metadata?.sources);
    (host._responseGrounding ||= []).push(metadata?.grounding);
    (host._responseRoutes ||= []).push(metadata?.requestedModel
        ? { requestedModel: metadata.requestedModel, reportedModel: metadata.reportedModel } : null);
    host._responseIds.push(id || null);
    // Typed and screen cards follow their IPC owner. Voice streams can also
    // mark a card unconfirmed until the provider validates its final chunk.
    if (owner ? owner.outcome !== 'success' : id && metadata.incomplete === true) host._incompleteResponses.add(id);
    if (id) host._responseRequestIndex.set(id, host.responses.length - 1);
    if ((wasOnLatest && canFollow) || host.currentResponseIndex === -1) {
        host.currentResponseIndex = host.responses.length - 1;
    }
    host.requestUpdate();
}

export function updateResponseState(host, response, metadata) {
    if (metadata?.uiEpoch !== undefined && metadata.uiEpoch !== host._uiSessionEpoch) return;
    const id = metadata?.requestId;
    if (id && !host._responseRequestIndex.has(id)) return addResponseState(host, response, metadata);

    const index = id ? host._responseRequestIndex.get(id) : host.responses.length - 1;
    if (index < 0) return addResponseState(host, response, metadata);
    if (metadata?.requestedModel) (host._responseRoutes ||= [])[index] = {
        requestedModel: metadata.requestedModel, reportedModel: metadata.reportedModel,
    };
    if (metadata?.sources) (host._responseSources ||= [])[index] = metadata.sources;
    if (metadata?.grounding) (host._responseGrounding ||= [])[index] = metadata.grounding;

    if (id && metadata.incomplete === false) host._incompleteResponses.delete(id);
    const next = [...host.responses];
    next[index] = String(response || '');
    host.responses = next;
    host.requestUpdate();
}
