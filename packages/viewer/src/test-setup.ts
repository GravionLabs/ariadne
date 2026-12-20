// jsdom (31.2 and later) throws from `setPointerCapture` for a pointer that is not active, and a
// pointer is only ever active for an event the browser raised itself, never for a dispatched one.
Element.prototype.setPointerCapture = () => {};
