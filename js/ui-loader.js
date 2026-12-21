// Chooses which interface this browser loads, before the app starts.
// Children's homes keep the home interface (js/bundle.js, css/*.css) exactly as before.
// Family spaces get the new interface (js/family-bundle.js, css/family/*.css).
// The space type comes from the last sign-in (js/core/space.js rememberSpaceType); if it was
// wrong, the app reloads once with the right one.
(function () {
  var t = 'home';
  try {
    // Signed out: everyone gets the new sign-in page (family interface). After sign-in the
    // app learns the space type and reloads once into the right interface.
    var signedIn = !!localStorage.getItem('chm_firebase_user_session');
    t = (!signedIn || localStorage.getItem('ayusha-space-type') === 'family') ? 'family' : 'home';
  } catch (e) { }
  window.__AYUSHA_UI = t;
  var V = 'f14'; // one version for both interfaces; /api/version reads it from here
  if (t === 'family') {
    window.__AYUSHA_LEGACY_SERVER = true;
    var links = document.querySelectorAll('link[rel="stylesheet"][href^="css/"]');
    for (var i = 0; i < links.length; i++) {
      var name = links[i].getAttribute('href').split('?')[0].replace('css/', '');
      links[i].setAttribute('href', 'css/family/' + name + '?v=' + V);
    }
    var p = document.createElement('link');
    p.rel = 'stylesheet'; p.href = 'css/family/print.css?v=' + V;
    document.head.appendChild(p);
  }
  document.addEventListener('DOMContentLoaded', function () {
    var s = document.createElement('script');
    s.src = t === 'family' ? 'js/family-bundle.js?v=' + V : 'js/bundle.js?v=' + V;
    document.body.appendChild(s);
  });
})();
