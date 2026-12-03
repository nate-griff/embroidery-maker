// The planner worker (Stage 8a): an ES module worker that holds GEOS, the outline libraries and the
// loaded fonts for the life of the page (a cancel never terminates it, R2). `main.tsx` starts it.
// Original code.
import { webFonts } from '../fonts/load';
import { createPlannerHost, webPlannerDeps } from './host';
import type { PlanReply, PlanRequest } from './protocol';

// The app's TS lib is the DOM's, where `self` is a Window; in a worker it is the worker's scope.
const scope = self as unknown as {
  onmessage: ((e: { data: PlanRequest }) => void) | null;
  postMessage(r: PlanReply): void;
};

const handle = createPlannerHost({
  ...webPlannerDeps(webFonts()),
  post: (r) => scope.postMessage(r),
  // a macrotask, so a cancel waiting in the message queue is handled between objects (R2)
  yieldTask: () => new Promise((r) => setTimeout(r, 0)),
});

scope.onmessage = (e) => handle(e.data);
