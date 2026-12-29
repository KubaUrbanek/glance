import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  PhotoItem,
  PhotosResponse,
} from '../types';
import { photoCaption, clearPhotoCache, findCachedPhoto, loadPhoto } from '../utils/photoCache';
import { buildCollageDeck } from '../utils/collage';
import type { CollageFrame } from '../utils/collage';
import { getDemoPhotosResponse, isPhotosDemoMode } from '../data/demoPhotos';
import { formatPhotoDate, type Caption } from '../utils/photoCaption';

var DEFAULT_PHOTO_INTERVAL_SEC = 15;
var CROSSFADE_MS = 950;

interface PhotosDashboardProps {
  isActive: boolean;
  slideIntervalSeconds?: number;
  paused: boolean;
  onTogglePause: () => void;
  isRefreshing: boolean;
  onRefresh: () => void;
  onUnauthorized?: () => void;
}

function PhotoFrameView(props: {
  frame: CollageFrame;
  active: boolean;
  outgoing?: boolean;
  pending?: boolean;
}) {
  var item = props.frame.items[0];
  var isQnap = item && item.id.indexOf('qnap-') === 0;
  var source = isQnap ? item.fullUrl : '';
  var [image, setImage] = useState<{ source: string; url: string } | null>(null);
  var [failed, setFailed] = useState(false);

  useEffect(function () {
    if (!source || !props.active || props.outgoing || props.pending || document.hidden) return;
    var request = new AbortController();
    function stopIfHidden() {
      if (document.hidden) request.abort();
    }
    document.addEventListener('visibilitychange', stopIfHidden);
    setFailed(false);
    loadPhoto(source, request.signal).then(function (url) {
      if (!request.signal.aborted) setImage({ source: source, url: url });
    }).catch(function () {
      if (!request.signal.aborted) setFailed(true);
    });
    return function () {
      request.abort();
      document.removeEventListener('visibilitychange', stopIfHidden);
    };
  }, [source, props.active, props.outgoing, props.pending]);

  const [caption, setCaption] = useState<{ url: string; data: Caption } | null>(null);
  const url = findCachedPhoto(source) || (image && image.source === source ? image.url : '');
  useEffect(() => {
    if (!url || !props.active || props.outgoing || document.hidden) return;
    let cancelled = false;
    photoCaption(url).then(data => {
      if (!cancelled) setCaption({ url, data });
    });
    return () => { cancelled = true; };
  }, [url, props.active, props.outgoing]);

  if (!props.active) return null;
  if (!isQnap) return props.outgoing ? null : renderCollageFrame(props.frame);
  if (!url) return failed ? <p class="photos-frame-status" role="status">Zdjęcie jest niedostępne.</p> : null;
  return renderCollageFrame({
    ...props.frame,
    items: [{ ...item, ...(caption?.url === url ? caption.data : {}), fullUrl: url, tileUrl: url }],
  });
}

function renderPhotoMeta(
  item: PhotoItem,
  isSingle: boolean
) {
  var loc = item.location || '';
  var date = formatPhotoDate(item);
  if (!loc && !date) {
    return null;
  }
  return (
    <div
      class={
        isSingle
          ? 'photo-meta-overlay photo-meta-overlay-single'
          : 'photo-meta-overlay'
      }
    >
      <div class="photo-meta-line">
        {loc ? <span class="photo-meta-loc">{loc}</span> : null}
        {loc && date ? (
          <span class="photo-meta-sep" aria-hidden="true">
            ·
          </span>
        ) : null}
        {date ? <span class="photo-meta-date">{date}</span> : null}
      </div>
    </div>
  );
}

function renderCollageFrame(
  frame: CollageFrame
) {
  var items = frame.items;

  if (frame.layout === 'single' && items.length >= 1) {
    return (
      <div class="collage-single">
        <img
          class="collage-img"
          src={items[0].fullUrl}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
        />
        {renderPhotoMeta(items[0], true)}
      </div>
    );
  }

  if (frame.layout === 'single-portrait' && items.length >= 1) {
    return (
      <div class="collage-single-portrait">
        <img
          class="collage-bg-blur"
          src={items[0].tileUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          referrerPolicy="no-referrer"
        />
        <img
          class="collage-img-contain"
          src={items[0].fullUrl}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
        />
        {renderPhotoMeta(items[0], true)}
      </div>
    );
  }

  if (frame.layout === 'duo-vertical' && items.length >= 2) {
    return (
      <div class="collage-row">
        <div class="collage-tile collage-tile-half">
          <img
            class="collage-img"
            src={items[0].tileUrl}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
          />
          {renderPhotoMeta(items[0], false)}
        </div>
        <div class="collage-tile collage-tile-half collage-tile-last">
          <img
            class="collage-img"
            src={items[1].tileUrl}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
          />
          {renderPhotoMeta(items[1], false)}
        </div>
      </div>
    );
  }

  if (frame.layout === 'trio-vertical' && items.length >= 3) {
    return (
      <div class="collage-row">
        <div class="collage-tile collage-tile-third">
          <img
            class="collage-img"
            src={items[0].tileUrl}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
          />
          {renderPhotoMeta(items[0], false)}
        </div>
        <div class="collage-tile collage-tile-third">
          <img
            class="collage-img"
            src={items[1].tileUrl}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
          />
          {renderPhotoMeta(items[1], false)}
        </div>
        <div class="collage-tile collage-tile-third collage-tile-last">
          <img
            class="collage-img"
            src={items[2].tileUrl}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
          />
          {renderPhotoMeta(items[2], false)}
        </div>
      </div>
    );
  }

  if (frame.layout === 'bento-left' && items.length >= 3) {
    return (
      <div class="collage-row">
        <div class="collage-tile collage-bento-hero">
          <img
            class="collage-img"
            src={items[0].tileUrl}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
          />
          {renderPhotoMeta(items[0], false)}
        </div>
        <div class="collage-bento-stack collage-tile-last">
          <div class="collage-tile collage-bento-cell">
            <img
              class="collage-img"
              src={items[1].tileUrl}
              alt=""
              draggable={false}
              referrerPolicy="no-referrer"
            />
            {renderPhotoMeta(items[1], false)}
          </div>
          <div class="collage-tile collage-bento-cell collage-bento-cell-last">
            <img
              class="collage-img"
              src={items[2].tileUrl}
              alt=""
              draggable={false}
              referrerPolicy="no-referrer"
            />
            {renderPhotoMeta(items[2], false)}
          </div>
        </div>
      </div>
    );
  }

  if (frame.layout === 'bento-right' && items.length >= 3) {
    return (
      <div class="collage-row">
        <div class="collage-bento-stack collage-bento-stack-left">
          <div class="collage-tile collage-bento-cell">
            <img
              class="collage-img"
              src={items[1].tileUrl}
              alt=""
              draggable={false}
              referrerPolicy="no-referrer"
            />
            {renderPhotoMeta(items[1], false)}
          </div>
          <div class="collage-tile collage-bento-cell collage-bento-cell-last">
            <img
              class="collage-img"
              src={items[2].tileUrl}
              alt=""
              draggable={false}
              referrerPolicy="no-referrer"
            />
            {renderPhotoMeta(items[2], false)}
          </div>
        </div>
        <div class="collage-tile collage-bento-hero collage-tile-last">
          <img
            class="collage-img"
            src={items[0].tileUrl}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
          />
          {renderPhotoMeta(items[0], false)}
        </div>
      </div>
    );
  }

  // Fallback
  if (items.length >= 1) {
    return (
      <div class="collage-single">
        <img
          class="collage-img"
          src={items[0].fullUrl}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
        />
        {renderPhotoMeta(items[0], true)}
      </div>
    );
  }
  return null;
}

export function PhotosDashboard(props: PhotosDashboardProps) {
  var _respState = useState<PhotosResponse | null>(null);
  var resp = _respState[0];
  var setResp = _respState[1];

  var _loadingState = useState<boolean>(false);
  var isLoading = _loadingState[0];
  var setIsLoading = _loadingState[1];

  var _errorState = useState<string | null>(null);
  var loadError = _errorState[0];
  var setLoadError = _errorState[1];

  var _deckState = useState<CollageFrame[]>([]);
  var deck = _deckState[0];
  var setDeck = _deckState[1];

  var _idxState = useState<number>(0);
  var frameIdx = _idxState[0];
  var setFrameIdx = _idxState[1];

  var _prevFrameState = useState<CollageFrame | null>(null);
  var prevFrame = _prevFrameState[0];
  var setPrevFrame = _prevFrameState[1];

  var _timerResetState = useState<number>(0);
  var timerResetTick = _timerResetState[0];
  var [interacting, setInteracting] = useState(false);
  var [coverFrame, setCoverFrame] = useState<CollageFrame | null>(null);
  var prefillStarted = useRef(false);
  var wasInGallery = useRef(props.isActive);
  var [nextCover, setNextCover] = useState<string | null>(null);
  var [pageVisible, setPageVisible] = useState(!document.hidden);
  var active = props.isActive && pageVisible;
  // Keep the selected frame live for manual navigation while background work is stopped.
  const playing = active && !props.paused;
  var setTimerResetTick = _timerResetState[1];

  var photosRef = useRef<PhotoItem[]>([]);
  var deckRef = useRef<CollageFrame[]>([]);
  var frameIdxRef = useRef<number>(0);
  var deckRoundRef = useRef<number>(1);
  var lastFetchMsRef = useRef<number>(0);
  var fadeTimerRef = useRef<number | null>(null);
  var touchStartRef = useRef<{ x: number; y: number } | null>(null);
  var mouseStartRef = useRef<{ x: number; y: number } | null>(null);
  var suppressTapUntilRef = useRef<number>(0);
  var wheelCooldownRef = useRef<number>(0);
  var unmountedRef = useRef<boolean>(false);

  deckRef.current = deck;
  frameIdxRef.current = frameIdx;

  function applyPhotoList(photos: PhotoItem[]) {
    var prevIds = '';
    for (var i = 0; i < photosRef.current.length; i++) {
      prevIds += photosRef.current[i].id + ',';
    }
    var nextIds = '';
    for (var j = 0; j < photos.length; j++) {
      nextIds += photos[j].id + ',';
    }
    photosRef.current = photos;

    // Only rebuild the deck if we don't have one yet or the album contents changed
    if (deckRef.current.length === 0 || prevIds !== nextIds) {
      deckRoundRef.current += 1;
      var nextDeck = buildCollageDeck(photos, deckRoundRef.current, photos[0]?.id.indexOf('qnap-') === 0);
      if (coverFrame && nextDeck.length > 0 && deckRef.current.length === 0) {
        var prefilled = coverFrame.items[0].fullUrl;
        nextDeck = [coverFrame].concat(nextDeck.filter(function (frame) {
          return !frame.items.some(function (item) { return item.fullUrl === prefilled; });
        }));
      }
      setDeck(nextDeck);
      setFrameIdx(0);
      setPrevFrame(null);
    }
  }

  function fetchPhotos(showLoading: boolean, signal: AbortSignal) {
    // Demo mode (?demo=photos): bundled stock photos instead of /api/photos
    if (isPhotosDemoMode()) {
      var demo = getDemoPhotosResponse();
      setResp(demo);
      setLoadError(null);
      setIsLoading(false);
      lastFetchMsRef.current = Date.now();
      applyPhotoList(demo.photos);
      return Promise.resolve(demo);
    }
    if (showLoading) {
      setIsLoading(true);
    }
    return fetch('/api/photos', { cache: 'no-store', credentials: 'same-origin', signal: signal })
      .then(function (r) {
        if (r.status === 401) {
          if (props.onUnauthorized) props.onUnauthorized();
          return null;
        }
        if (!r.ok) {
          throw new Error('HTTP ' + String(r.status));
        }
        return r.json();
      })
      .then(function (json: PhotosResponse | null) {
        if (signal.aborted || document.hidden || !json || !json.galleryUrl) return json;
        var galleryURL = json.galleryUrl;
        return fetch(galleryURL, { credentials: 'omit', cache: 'no-store', signal: signal })
          .then(function (response) {
            if (!response.ok) throw new Error('Album QNAP jest niedostępny.');
            return response.json();
          })
          .then(function (items: Array<{ id: string; width: number; height: number; cover?: boolean }>) {
            var photos = items.map(function (item): PhotoItem {
              var imageURL = new URL(item.cover ? 'cover' : 'image/' + encodeURIComponent(item.id), galleryURL).href;
              return {
                id: 'qnap-' + item.id, width: item.width, height: item.height,
                aspect: item.width > 0 && item.height > 0 ? item.width / item.height : 1,
                fullUrl: imageURL, tileUrl: imageURL,
              };
            });
            return { ...json, photos: photos, photoCount: photos.length, albumCount: 1 };
          })
          .catch(function () {
            throw new Error('Brak połączenia z prywatną galerią QNAP.');
          });
      })
      .then(function (json: PhotosResponse | null) {
        if (signal.aborted || unmountedRef.current || !json) return json;
        setResp(json);
        setLoadError(null);
        setIsLoading(false);
        lastFetchMsRef.current = Date.now();
        applyPhotoList(json.photos || []);
        return json;
      })
      .catch(function (err) {
        if (signal.aborted || unmountedRef.current) return null;
        setLoadError(err && err.message ? String(err.message) : 'Błąd sieci');
        setIsLoading(false);
        return null;
      });
  }

  function stepFrame(delta: number, manual: boolean, instant?: boolean) {
    var curDeck = deckRef.current;
    if (curDeck.length < 2) return null;

    var curIdx = frameIdxRef.current;
    var curFrame = curDeck[curIdx] || null;
    var nextIdx = curIdx + delta;

    // Reshuffle a fresh collage deck after completing a full pass
    if (nextIdx >= curDeck.length) {
      if (photosRef.current.length > 0) {
        deckRoundRef.current += 1;
        var freshDeck = buildCollageDeck(photosRef.current, deckRoundRef.current, photosRef.current[0].id.indexOf('qnap-') === 0);
        if (freshDeck.length > 0) {
          // Avoid repeating the exact same first photo across deck boundaries if possible
          if (
            curFrame &&
            freshDeck.length > 1 &&
            curFrame.items.length > 0 &&
            freshDeck[0].items.length > 0 &&
            freshDeck[0].items[0].id === curFrame.items[0].id
          ) {
            var swap = freshDeck[0];
            freshDeck[0] = freshDeck[1];
            freshDeck[1] = swap;
          }
          if (instant) {
            if (fadeTimerRef.current !== null) {
              window.clearTimeout(fadeTimerRef.current);
              fadeTimerRef.current = null;
            }
            setPrevFrame(null);
          } else {
            setPrevFrame(curFrame);
            schedulePrevClear();
          }
          setDeck(freshDeck);
          setFrameIdx(0);
          if (manual) {
            setTimerResetTick(function (n) {
              return n + 1;
            });
          }
          return freshDeck[0];
        }
      }
      nextIdx = 0;
    } else if (nextIdx < 0) {
      nextIdx = curDeck.length - 1;
    }

    if (instant) {
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      setPrevFrame(null);
    } else {
      setPrevFrame(curFrame);
      schedulePrevClear();
    }
    setFrameIdx(nextIdx);

    if (manual) {
      setTimerResetTick(function (n) {
        return n + 1;
      });
    }
    return curDeck[nextIdx];
  }

  function schedulePrevClear() {
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
    }
    fadeTimerRef.current = window.setTimeout(function () {
      fadeTimerRef.current = null;
      setPrevFrame(null);
    }, CROSSFADE_MS + 60);
  }

  useEffect(function () {
    function syncVisibility() { setPageVisible(!document.hidden); }
    document.addEventListener('visibilitychange', syncVisibility);
    return function () { document.removeEventListener('visibilitychange', syncVisibility); };
  }, []);

  useEffect(function () {
    if (props.paused || active || !pageVisible || document.hidden || prefillStarted.current ||
        photosRef.current.length > 0 || isPhotosDemoMode()) return;
    prefillStarted.current = true;
    var request = new AbortController();
    function stopIfHidden() { if (document.hidden) request.abort(); }
    document.addEventListener('visibilitychange', stopIfHidden);
    fetch('/api/photos?cover=1', { cache: 'no-store', credentials: 'same-origin', signal: request.signal })
      .then(function (response) {
        return response.status === 200 ? response.json() as Promise<PhotosResponse> : null;
      })
      .then(function (result) {
        if (!result || !result.coverUrl || request.signal.aborted || document.hidden) return;
        var source = result.coverUrl;
        return loadPhoto(source, request.signal, true).then(function () {
          if (request.signal.aborted) return;
          setCoverFrame({
            key: 'qnap-cover',
            layout: 'single-portrait',
            items: [{ id: 'qnap-cover', fullUrl: source, tileUrl: source, width: 0, height: 0, aspect: 1 }],
          });
        });
      })
      .catch(function () {});
    return function () {
      request.abort();
      document.removeEventListener('visibilitychange', stopIfHidden);
    };
  }, [active, pageVisible, props.paused]);

  useEffect(function () {
    var justLeft = wasInGallery.current && !props.isActive;
    wasInGallery.current = props.isActive;
    if (!justLeft || props.paused) return;
    var next = stepFrame(1, false, true);
    var item = next && next.items[0];
    setNextCover(item && item.id.indexOf('qnap-') === 0 ? item.fullUrl : null);
  }, [props.isActive, props.paused]);

  var selectedImage = (deck[frameIdx] || coverFrame)?.items[0]?.fullUrl;
  useEffect(function () {
    if (!nextCover || props.paused) return;
    if (selectedImage !== nextCover) {
      setNextCover(null);
      return;
    }
    if (!pageVisible || document.hidden) return;
    var request = new AbortController();
    function stopIfHidden() { if (document.hidden) request.abort(); }
    document.addEventListener('visibilitychange', stopIfHidden);
    loadPhoto(nextCover, request.signal, true).catch(function () {}).then(function () {
      if (!request.signal.aborted) setNextCover(null);
    });
    return function () {
      request.abort();
      document.removeEventListener('visibilitychange', stopIfHidden);
    };
  }, [nextCover, selectedImage, pageVisible, props.paused]);

  useEffect(function () {
    if (!playing || document.hidden) return;
    if (lastFetchMsRef.current > 0 && Date.now() - lastFetchMsRef.current < 5 * 60 * 1000) return;
    var request = new AbortController();
    function stopIfHidden() { if (document.hidden) request.abort(); }
    document.addEventListener('visibilitychange', stopIfHidden);
    void fetchPhotos(photosRef.current.length === 0, request.signal);
    return function () {
      request.abort();
      document.removeEventListener('visibilitychange', stopIfHidden);
    };
  }, [playing]);

  var photoIntervalMs =
    typeof props.slideIntervalSeconds === 'number' && props.slideIntervalSeconds >= 3
      ? props.slideIntervalSeconds * 1000
      : DEFAULT_PHOTO_INTERVAL_SEC * 1000;

  // Shuffle & advance to the next collage on the configured interval while Photos slide is active
  useEffect(
    function () {
      if (!playing || interacting || deck.length <= 1) {
        return;
      }
      var timerId = window.setTimeout(function () {
        if (!document.hidden) stepFrame(1, false);
      }, photoIntervalMs);

      return function () {
        window.clearTimeout(timerId);
      };
    },
    [playing, interacting, deck, frameIdx, timerResetTick, photoIntervalMs]
  );

  // Clean up crossfade timer on unmount
  useEffect(function () {
    unmountedRef.current = false;
    return function () {
      unmountedRef.current = true;
      clearPhotoCache();
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
      }
    };
  }, []);

  function handleTouchStart(e: TouchEvent) {
    setInteracting(true);
    if (!e.touches || e.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  }

  function handleTouchCancel() {
    setInteracting(false);
    touchStartRef.current = null;
  }

  function handleTouchEnd(e: TouchEvent) {
    setInteracting(false);
    var start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || !e.changedTouches || e.changedTouches.length === 0) {
      return;
    }
    var dx = e.changedTouches[0].clientX - start.x;
    var dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) >= Math.abs(dy) * 1.25) {
      suppressTapUntilRef.current = Date.now() + 350;
      stepFrame(dx < 0 ? -1 : 1, true);
    }
  }

  function handleMouseDown(e: MouseEvent) {
    if (e.button !== 0) return;
    setInteracting(true);
    mouseStartRef.current = { x: e.clientX, y: e.clientY };
  }

  function handleMouseUp(e: MouseEvent) {
    setInteracting(false);
    var start = mouseStartRef.current;
    mouseStartRef.current = null;
    if (!start) return;
    var dx = e.clientX - start.x;
    var dy = e.clientY - start.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) >= Math.abs(dy) * 1.25) {
      suppressTapUntilRef.current = Date.now() + 350;
      stepFrame(dx < 0 ? -1 : 1, true);
    }
  }

  function handleMouseLeave() {
    setInteracting(false);
    mouseStartRef.current = null;
  }

  function handleWheel(e: WheelEvent) {
    if (Math.abs(e.deltaX) < 24 || Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.4) {
      return;
    }
    var now = Date.now();
    if (now < wheelCooldownRef.current) return;
    wheelCooldownRef.current = now + 420;
    stepFrame(e.deltaX > 0 ? 1 : -1, true);
  }

  function handleStageClick(e: MouseEvent) {
    if (Date.now() < suppressTapUntilRef.current) return;
    if (deckRef.current.length <= 1) return;
    var target = e.target as HTMLElement | null;
    if (target && target.closest && target.closest('button')) return;
    var width = window.innerWidth || 1024;
    if (e.clientX < width * 0.32) {
      stepFrame(-1, true);
    } else {
      stepFrame(1, true);
    }
  }

  var currentFrame = deck.length > 0 ? deck[frameIdx] || deck[0] : coverFrame;
  var isConfigured = resp ? resp.configured : true;
  const playbackLabel = props.paused ? 'Wznów pokaz' : 'Wstrzymaj pokaz';

  return (
    <div
      class="photos-slide"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
      onWheel={handleWheel}
      onClick={handleStageClick}
    >
      {currentFrame ? (
        <div class="photos-stage">
          {prevFrame && prevFrame.key !== currentFrame.key ? (
            <div
              key={'prev-' + prevFrame.key}
              class="photos-frame photos-frame-out"
              aria-hidden="true"
            >
              <PhotoFrameView frame={prevFrame} active={active} outgoing />
            </div>
          ) : null}
          <div
            key={'cur-' + currentFrame.key}
            class={
              prevFrame && prevFrame.key !== currentFrame.key
                ? 'photos-frame photos-frame-in'
                : 'photos-frame'
            }
          >
            <PhotoFrameView frame={currentFrame} active={active} pending={nextCover !== null} />
          </div>
          {active && deck.length > 1 && (
            <button type="button" class="photo-playback" aria-label={playbackLabel}
              title={playbackLabel} onClick={props.onTogglePause}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d={props.paused ? 'M7 4v16l13-8z' : 'M5 4h5v16H5zM14 4h5v16h-5z'} />
              </svg>
            </button>
          )}

        </div>
      ) : (
        <div class="photos-empty-wrap">
          <div class="photos-empty-card">
            <svg
              width="36"
              height="36"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="photos-empty-icon"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <circle cx="8.5" cy="9.5" r="1.5" />
              <path d="M21 15l-5-5L5 20" />
            </svg>
            <div class="photos-empty-title">
              {isLoading
                ? 'Wczytywanie udostępnionego albumu…'
                : !isConfigured
                  ? 'Ramka zdjęć QNAP'
                  : loadError
                    ? 'Nie udało się wczytać albumu'
                    : 'Brak zdjęć'}
            </div>
            <div class="photos-empty-sub">
              {isLoading
                ? 'Pobieranie zdjęć'
                : !isConfigured
                  ? 'Galeria QNAP czeka na połączenie.'
                  : loadError
                    ? loadError
                    : resp && resp.warnings && resp.warnings.length > 0
                      ? resp.warnings[0]
                      : 'Sprawdź, czy folder na QNAP-ie zawiera obsługiwane zdjęcia.'}
            </div>
            {!isLoading ? (
              <button
                type="button"
                class="photos-retry-btn"
                onClick={function () {
                  props.onRefresh();
                }}
                disabled={props.isRefreshing}
              >
                {props.isRefreshing ? 'Odświeżanie…' : 'Odśwież'}
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
