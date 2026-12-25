// Keyboard activation for DOM buttons floating over the 3D store.
//
// InputManager (src/input.ts) listens on window and preventDefault()s Enter and
// Space, because in the store those mean "OK". That also cancels the browser's
// own "Enter clicks the focused button", so a button reached with Tab could be
// seen but never pressed. Keeping the two keys on the button restores it. The
// resulting click is a real one, with user activation.

export function keepKeysOnButton(button: HTMLElement): void {
  button.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.stopPropagation();
    } else if (e.key.startsWith('Arrow') || e.key === 'Escape') {
      button.blur(); // any navigation key goes back to walking the store
    }
  });
}
