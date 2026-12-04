// Inlined in <head> so the theme is right before first paint. Static string: nothing is interpolated into it.
// Mirrors parsePrefs (v1, theme) and sceneFromSearch (?scene=light, desktop only); prePaint.test.ts holds it to both.
export const PRE_PAINT_THEME = `(function(){var t="dark";
try{var p=JSON.parse(localStorage.getItem("mosaic.system.v1"));if(p&&p.v===1&&p.theme==="light")t="light"}catch(e){}
try{var s=new URLSearchParams(location.search).getAll("scene");if(location.pathname==="/"&&s.length===1&&s[0]==="light")t="light"}catch(e){}
document.documentElement.dataset.theme=t})()`;
