function openPremierePro() {
  const premiereProtocols = [
    'premiere://',
    'com.adobe.PremierePro://'
  ];

  if (typeof window !== 'undefined' && window.require) {
    try {
      const { shell } = window.require('electron');
      shell.openExternal(premiereProtocols[0]);
      return;
    } catch (error) {
      console.error('Could not open Premiere Pro:', error);
    }
  }

  if (typeof window !== 'undefined') {
    window.location.href = premiereProtocols[0];
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = openPremierePro;
}

if (typeof window !== 'undefined') {
  window.openPremierePro = openPremierePro;
}
