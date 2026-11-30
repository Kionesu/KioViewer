// Open Adobe Premiere Pro from the app or browser.
function openPremierePro() {
  const premiereProtocols = [
    'premiere://',
    'com.adobe.PremierePro://'
  ];

  // Electron apps can ask the operating system to open registered protocols.
  if (typeof window !== 'undefined' && window.require) {
    try {
      const { shell } = window.require('electron');
      shell.openExternal(premiereProtocols[0]);
      return;
    } catch (error) {
      console.error('Could not open Premiere Pro:', error);
    }
  }

  // Fall back to a protocol link for browsers.
  if (typeof window !== 'undefined') {
    window.location.href = premiereProtocols[0];
  }
}

// Export for modules and expose a browser-global function.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = openPremierePro;
}

if (typeof window !== 'undefined') {
  window.openPremierePro = openPremierePro;
}
