import React from 'react';

// Use original suggested items here, including when a saved version was edited.
export function PlacementReasons({plan}) {
  const requirements = new Map((plan.requirements || []).map(entry => [entry.id, entry]));
  return <ul className="placement-reasons">{plan.changes.map(change => {
    const item = plan.items.find(item => item.id === change.itemId);
    return <li key={change.itemId}><strong>{item?.name || 'Furniture'}:</strong> {change.reason}
      {item && <p className="small muted mb-1">Suggested position: X {item.x.toFixed(2)} m · Y {item.y.toFixed(2)} m · rotation {item.angle}°</p>}
      {!!change.requirementIds?.length && <div className="small"><strong>From your reviewed requirements</strong>
        <ul>{change.requirementIds.map(id => <li key={id}>{requirements.get(id).statement}</li>)}</ul>
      </div>}
    </li>;
  })}</ul>;
}
