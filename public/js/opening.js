// The opening film (video/opening-*.mp4): the city from the window, the doorman at the circus gate,
// the ticket, the gates opening, and at the end the front page itself. The live page sits in the
// same place underneath, so when the film ends the picture just dissolves into it.
// Plays when html[data-intro="full"] (decided in the page's <head>); fires "intro:done" at the end.
// The film has sound. Browsers usually refuse sound before the visitor has clicked anything, so
// then it plays muted, with a Sound button. If it can't play at all, or stalls, the page just shows.
(() => {
  const root = document.documentElement;
  const stage = document.getElementById('opening');
  if (!stage) return;
  if (root.dataset.intro !== 'full') { stage.remove(); return; }

  const video = stage.querySelector('.opening-video');
  const skip = stage.querySelector('.opening-skip');
  const soundBtn = stage.querySelector('.opening-sound');
  const DISSOLVE = 0.6; // seconds, from the film's last frame into the live page
  const QUICK = 0.35;   // seconds, when skipped or when the film can't play
  let done = false;
  let fading = false;
  let stall = 0;

  // The size that fits the screen: the film fills wide screens and is letterboxed on tall ones
  // (css/ink.css), so this is how many pixels wide it shows. 720p unless that would look soft.
  const tall = innerWidth / innerHeight < 4 / 3;
  const shownWidth = (tall ? innerWidth : Math.max(innerWidth, innerHeight * 16 / 9)) * Math.min(2, devicePixelRatio || 1);
  const big = shownWidth > 1400 && !navigator.connection?.saveData;

  function finish() {
    if (done) return;
    done = true;
    clearTimeout(stall);
    video.pause();
    root.classList.remove('intro-on');
    if ('scrollRestoration' in history) history.scrollRestoration = 'auto';
    stage.classList.add('is-done');
    setTimeout(() => stage.remove(), 700);
    document.dispatchEvent(new Event('intro:done'));
  }

  // Fade the picture out over the live page, then hand over.
  function dissolve(seconds) {
    if (fading || done) return;
    fading = true;
    clearTimeout(stall);
    stage.style.transition = `opacity ${seconds}s ease-out`;
    stage.style.opacity = '0';
    setTimeout(finish, seconds * 1000);
  }

  // No new frame for a while (a slow connection, a tab in the background): give up on the film.
  function watch(ms) {
    clearTimeout(stall);
    stall = setTimeout(() => dissolve(QUICK), ms);
  }

  video.addEventListener('playing', () => stage.classList.add('is-playing'));
  video.addEventListener('timeupdate', () => watch(3000));
  video.addEventListener('ended', () => dissolve(DISSOLVE));
  video.addEventListener('error', () => dissolve(QUICK));

  skip.addEventListener('click', () => dissolve(QUICK));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') dissolve(QUICK); });
  soundBtn.addEventListener('click', () => { video.muted = false; soundBtn.hidden = true; });

  scrollTo(0, 0);
  video.poster = 'video/opening-poster.webp';
  video.src = big ? 'video/opening-1080.mp4' : 'video/opening-720.mp4';
  video.preload = 'auto';
  watch(6000); // the first frame has this long to arrive
  video.play()
    .catch((err) => {
      if (err.name !== 'NotAllowedError') throw err;
      video.muted = true;
      soundBtn.hidden = false;
      return video.play();
    })
    .catch(() => dissolve(QUICK));
})();
