import {
  FilesetResolver,
  HandLandmarker
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

// =====================================
// 1. 页面元素
// =====================================

const canvas = document.getElementById("desktop");
const ctx = canvas.getContext("2d");

const video = document.getElementById("camera");
const startButton = document.getElementById("startCamera");
const statusText = document.getElementById("status");

const desktopImage = new Image();
const squishyImage = new Image();
const secondSquishyImage = new Image();

desktopImage.src = "./desktop.png";
squishyImage.src = "./squishy-source.png";
secondSquishyImage.src = "./new-squishy.webp";

let W = innerWidth;
let H = innerHeight;
let dpr = Math.min(devicePixelRatio || 1, 2);

let handLandmarker = null;
let cameraStarted = false;
let lastVideoTime = -1;
let lastDetectTime = 0;

const DETECT_INTERVAL = 50;

const spriteCanvas = document.createElement("canvas");
const secondSpriteCanvas = document.createElement("canvas");
let spriteReady = false;
let secondSpriteReady = false;
let activeIsSecond = false;
let swapAnimation = null;
let cornerSize = 138;


// =====================================
// 2. 玩偶状态
// =====================================

const toy = {
  x: W * 0.52,
  y: H * 0.52,

  // 握拳整体压缩
  squeeze: 0,
  targetSqueeze: 0,

  // 弹跳变形
  bounceY: 0,
  bounceScaleX: 1,
  bounceScaleY: 1
};

// 食指戳击状态
const poke = {
  active: false,
  x: 0.5,
  y: 0.5,
  strength: 0,
  targetStrength: 0,
  radius: 0.17
};

// 食指光标
const handCursor = {
  visible: false,
  initialized: false,
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0
};

// 手掌状态
let lastPalmGesture = "unknown";

// 弹跳动画
const bounce = {
  active: false,
  startTime: 0,
  duration: 900
};

let toyDrawWidth = 0;
let toyDrawHeight = 0;

// =====================================
// 3. 画布尺寸
// =====================================

function resizeCanvas() {
  W = innerWidth;
  H = innerHeight;
  dpr = Math.min(devicePixelRatio || 1, 2);

  canvas.width = W * dpr;
  canvas.height = H * dpr;

  canvas.style.width = W + "px";
  canvas.style.height = H + "px";

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  toy.x = W * 0.52;
  toy.y = H * 0.52;
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();

// 点击右上角等待中的捏捏，与中间的捏捏交换位置
canvas.addEventListener("click", (event) => {
  if (!secondSpriteReady || swapAnimation) return;

  const rect = canvas.getBoundingClientRect();
  const mx = event.clientX - rect.left;
  const my = event.clientY - rect.top;
  const hitSize = Math.min(150, W * 0.22);
  const hitX = W - hitSize - 22;
  const hitY = 22;

  if (
    mx >= hitX &&
    mx <= hitX + hitSize &&
    my >= hitY &&
    my <= hitY + hitSize
  ) {
    const now = performance.now();

    swapAnimation = {
      start: now,
      duration: 650,
      fromSecond: !activeIsSecond
    };

    activeIsSecond = !activeIsSecond;

    poke.active = false;
    poke.strength = 0;
    poke.targetStrength = 0;

    handCursor.visible = false;

    toy.squeeze = 0;
    toy.targetSqueeze = 0;

    lastPalmGesture = "unknown";

    triggerBounce();
  }
});

// =====================================
// 4. 图片背景处理
// =====================================

function removeImageBackground(
  image,
  targetCanvas = spriteCanvas
) {
  const w = image.naturalWidth;
  const h = image.naturalHeight;

  if (!w || !h) return;

  const temp = document.createElement("canvas");
  temp.width = w;
  temp.height = h;

  const tctx = temp.getContext("2d", {
    willReadFrequently: true
  });

  tctx.drawImage(image, 0, 0);

  const imageData = tctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  const corners = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1]
  ];

  const bg = [0, 0, 0];

  for (const [x, y] of corners) {
    const i = (y * w + x) * 4;

    bg[0] += data[i];
    bg[1] += data[i + 1];
    bg[2] += data[i + 2];
  }

  bg[0] /= 4;
  bg[1] /= 4;
  bg[2] /= 4;

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);

  let head = 0;
  let tail = 0;

  function isBackground(p) {
    const i = p * 4;

    const dr = data[i] - bg[0];
    const dg = data[i + 1] - bg[1];
    const db = data[i + 2] - bg[2];

    return Math.sqrt(
      dr * dr + dg * dg + db * db
    ) < 34;
  }

  function addPixel(x, y) {
    if (
      x < 0 || x >= w ||
      y < 0 || y >= h
    ) return;

    const p = y * w + x;

    if (visited[p]) return;

    visited[p] = 1;

    if (isBackground(p)) {
      queue[tail++] = p;
    }
  }

  for (let x = 0; x < w; x++) {
    addPixel(x, 0);
    addPixel(x, h - 1);
  }

  for (let y = 0; y < h; y++) {
    addPixel(0, y);
    addPixel(w - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];

    data[p * 4 + 3] = 0;

    const x = p % w;
    const y = Math.floor(p / w);

    addPixel(x + 1, y);
    addPixel(x - 1, y);
    addPixel(x, y + 1);
    addPixel(x, y - 1);
  }

  tctx.putImageData(imageData, 0, 0);

  targetCanvas.width = w;
  targetCanvas.height = h;

  targetCanvas
    .getContext("2d")
    .drawImage(temp, 0, 0);

  if (targetCanvas === spriteCanvas) {
    spriteReady = true;
    statusText.textContent = "捏捏加载成功";
  } else {
    secondSpriteReady = true;
  }
}

desktopImage.onerror = () => {
  statusText.textContent =
    "桌面图片加载失败，请检查 desktop.png";
};

squishyImage.onload = () => {
  removeImageBackground(squishyImage);
};

squishyImage.onerror = () => {
  statusText.textContent =
    "捏捏图片加载失败，请检查 squishy-source.png";
};

secondSquishyImage.onload = () => {
  removeImageBackground(
    secondSquishyImage,
    secondSpriteCanvas
  );
};

secondSquishyImage.onerror = () => {
  console.error(
    "第二只捏捏图片加载失败，请确认 new-squishy.webp 与 index.html 在同一目录"
  );
};

// =====================================
// 5. 基础计算
// =====================================

function distance(a, b) {
  return Math.hypot(
    a.x - b.x,
    a.y - b.y
  );
}

function clamp(value, min, max) {
  return Math.max(
    min,
    Math.min(max, value)
  );
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// =====================================
// 6. 摄像头启动
// =====================================

async function startCamera() {
  if (cameraStarted) return;

  startButton.disabled = true;
  statusText.textContent = "正在加载手势识别...";

  try {
    const vision =
      await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
      );

    handLandmarker =
      await HandLandmarker.createFromOptions(
        vision,
        {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
            delegate: "GPU"
          },
          runningMode: "VIDEO",
          numHands: 2
        }
      );

    const stream =
      await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 }
        }
      });

    video.srcObject = stream;
    await video.play();

    cameraStarted = true;

    startButton.textContent = "摄像头已开启";

    statusText.textContent =
      "伸出食指戳击，或张开手掌再握拳";

    detectHands();

  } catch (error) {
    console.error("摄像头启动失败：", error);

    statusText.textContent =
      "摄像头启动失败，请检查权限或网络";

    startButton.disabled = false;
  }
}

startButton.addEventListener("click", startCamera);

// 点击开始，进入捏捏交互页面
const enterButton =
  document.getElementById("enterButton");

const startPage =
  document.getElementById("startPage");

enterButton.addEventListener("click", () => {
  startPage.style.display = "none";
  startCamera();
});

// =====================================
// 7. 识别手指状态（关节角度 + 防误判）
// =====================================

function getFingerAngle(mcp, pip, tip) {
  const ax = mcp.x - pip.x;
  const ay = mcp.y - pip.y;
  const az = (mcp.z || 0) - (pip.z || 0);

  const bx = tip.x - pip.x;
  const by = tip.y - pip.y;
  const bz = (tip.z || 0) - (pip.z || 0);

  const dot =
    ax * bx + ay * by + az * bz;

  const lenA = Math.hypot(ax, ay, az);
  const lenB = Math.hypot(bx, by, bz);

  if (lenA === 0 || lenB === 0) return 0;

  const cos = clamp(
    dot / (lenA * lenB),
    -1,
    1
  );

  return Math.acos(cos) * 180 / Math.PI;
}

function getHandState(hand) {
  const fingerJoints = [
    [5, 6, 8],
    [9, 10, 12],
    [13, 14, 16],
    [17, 18, 20]
  ];

  const angles = fingerJoints.map(
    ([mcp, pip, tip]) =>
      getFingerAngle(
        hand[mcp],
        hand[pip],
        hand[tip]
      )
  );

  const STRAIGHT_ANGLE = 155;
  const BENT_ANGLE = 125;

  const extended = angles.map(
    angle => angle >= STRAIGHT_ANGLE
  );

  const bent = angles.map(
    angle => angle <= BENT_ANGLE
  );

  const extendedCount =
    extended.filter(Boolean).length;

  const bentCount =
    bent.filter(Boolean).length;

  const indexExtended = extended[0];

  const otherExtendedCount =
    extended.slice(1).filter(Boolean).length;

  const pointing =
    indexExtended &&
    otherExtendedCount <= 1;

  const openPalm = extendedCount === 4;

  const fist =
    bentCount === 4 &&
    !indexExtended;

  let palmGesture = "partial";

  if (pointing) {
    palmGesture = "partial";
  } else if (openPalm) {
    palmGesture = "open";
  } else if (fist) {
    palmGesture = "fist";
  }

  return {
    hand,
    angles,
    extended,
    bent,
    extendedCount,
    pointing,
    palmGesture
  };
}

// =====================================
// 8. 食指戳击位置判断
// =====================================

function handlePokeAtPosition(px, py) {
  const width = toyDrawWidth;
  const height = toyDrawHeight;

  if (!width || !height) return false;

  const dx =
    (px - toy.x) / width + 0.5;

  const dy =
    (py - toy.y) / height + 0.5;

  const inside =
    dx >= 0.02 && dx <= 0.98 &&
    dy >= 0.02 && dy <= 0.98;

  if (inside) {
    poke.active = true;
    poke.x = dx;
    poke.y = dy;
    poke.targetStrength = 1;

    return true;
  }

  return false;
}

// =====================================
// 9. 触发整体弹跳
// =====================================

function triggerBounce() {
  bounce.active = true;
  bounce.startTime = performance.now();
}

// =====================================
// 10. 手势检测主循环
// =====================================

function detectHands() {
  if (
    !handLandmarker ||
    video.readyState < 2
  ) {
    requestAnimationFrame(detectHands);
    return;
  }

  const now = performance.now();

  if (
    now - lastDetectTime >= DETECT_INTERVAL &&
    video.currentTime !== lastVideoTime
  ) {
    lastDetectTime = now;
    lastVideoTime = video.currentTime;

    const result =
      handLandmarker.detectForVideo(video, now);

    const hands = result.landmarks || [];

    const states = hands.map(getHandState);

    // A. 食指识别

    const pointingHand = states.find(
      state => state.pointing
    );

    if (pointingHand) {
      const finger = pointingHand.hand[8];

      const rawX = (1 - finger.x) * W;
      const rawY = finger.y * H;

      if (!handCursor.initialized) {
        handCursor.x = rawX;
        handCursor.y = rawY;

        handCursor.targetX = rawX;
        handCursor.targetY = rawY;

        handCursor.initialized = true;
      } else {
        handCursor.targetX = rawX;
        handCursor.targetY = rawY;
      }

      handCursor.visible = true;

      const poked = handlePokeAtPosition(
        handCursor.x,
        handCursor.y
      );

      if (!poked) {
        poke.active = false;
        poke.targetStrength = 0;
      }

    } else {
      handCursor.visible = false;
      handCursor.initialized = false;

      poke.active = false;
      poke.targetStrength = 0;
    }

    // B. 手掌张开和握拳识别

    const palmState = states.find(
      state =>
        state.palmGesture === "open" ||
        state.palmGesture === "fist"
    );

    if (palmState) {
      const gesture = palmState.palmGesture;

      if (gesture === "fist") {
        toy.targetSqueeze = 1;

        lastPalmGesture = "fist";

        statusText.textContent =
          "握拳！捏捏被压扁了";

      } else if (gesture === "open") {
        toy.targetSqueeze = 0;

        if (lastPalmGesture === "fist") {
          triggerBounce();
        }

        lastPalmGesture = "open";

        statusText.textContent =
          "张开手掌！捏捏弹起来了";
      }

    } else if (hands.length === 0) {
      toy.targetSqueeze = 0;
      lastPalmGesture = "unknown";

      statusText.textContent =
        "请把手放进摄像头画面";

    } else {
      statusText.textContent =
        handCursor.visible
          ? "食指戳一戳捏捏"
          : "请伸出食指，或张开手掌再握拳";
    }

    if (hands.length === 0) {
      poke.active = false;
      poke.targetStrength = 0;
    }
  }

  requestAnimationFrame(detectHands);
}

// =====================================
// 11. 网格三角形绘制
// =====================================

function drawTriangle(
  source,
  sourcePoints,
  targetPoints
) {
  const [x0, y0] = sourcePoints[0];
  const [x1, y1] = sourcePoints[1];
  const [x2, y2] = sourcePoints[2];

  const [u0, v0] = targetPoints[0];
  const [u1, v1] = targetPoints[1];
  const [u2, v2] = targetPoints[2];

  const den =
    x0 * (y1 - y2) +
    x1 * (y2 - y0) +
    x2 * (y0 - y1);

  if (Math.abs(den) < 0.001) return;

  const a =
    (
      u0 * (y1 - y2) +
      u1 * (y2 - y0) +
      u2 * (y0 - y1)
    ) / den;

  const c =
    (
      u0 * (x2 - x1) +
      u1 * (x0 - x2) +
      u2 * (x1 - x0)
    ) / den;

  const e =
    (
      u0 * (x1 * y2 - x2 * y1) +
      u1 * (x2 * y0 - x0 * y2) +
      u2 * (x0 * y1 - x1 * y0)
    ) / den;

  const b =
    (
      v0 * (y1 - y2) +
      v1 * (y2 - y0) +
      v2 * (y0 - y1)
    ) / den;

  const d =
    (
      v0 * (x2 - x1) +
      v1 * (x0 - x2) +
      v2 * (x1 - x0)
    ) / den;

  const f =
    (
      v0 * (x1 * y2 - x2 * y1) +
      v1 * (x2 * y0 - x0 * y2) +
      v2 * (x0 * y1 - x1 * y0)
    ) / den;

  ctx.save();

  ctx.beginPath();
  ctx.moveTo(u0, v0);
  ctx.lineTo(u1, v1);
  ctx.lineTo(u2, v2);
  ctx.closePath();
  ctx.clip();

  ctx.setTransform(
    dpr * a,
    dpr * b,
    dpr * c,
    dpr * d,
    dpr * e,
    dpr * f
  );

  ctx.drawImage(source, 0, 0);

  ctx.restore();
}

// =====================================
// 12. 绘制软胶玩偶
// =====================================

function drawSquishy(
  sourceCanvas = spriteCanvas,
  centerX = toy.x,
  centerY = toy.y,
  allowPoke = true
) {
  if (
    !sourceCanvas ||
    !sourceCanvas.width ||
    !sourceCanvas.height
  ) return;

  const cols = 12;
  const rows = 12;

  const width = toyDrawWidth;
  const height = toyDrawHeight;

  const points = [];

  const overallScaleX =
    (1 + toy.squeeze * 0.18) *
    toy.bounceScaleX;

  const overallScaleY =
    (1 - toy.squeeze * 0.28) *
    toy.bounceScaleY;

  const radius =
    Math.min(width, height) * poke.radius;

  for (let y = 0; y <= rows; y++) {
    points[y] = [];

    for (let x = 0; x <= cols; x++) {
      const u = x / cols;
      const v = y / rows;

      let dx =
        (u - 0.5) * width * overallScaleX;

      let dy =
        (v - 0.5) * height * overallScaleY;

      dy += toy.bounceY;

      // 食指局部戳击变形

      if (
        allowPoke &&
        poke.strength > 0.01
      ) {
        const px = (poke.x - 0.5) * width;
        const py = (poke.y - 0.5) * height;

        const vx = px - dx;
        const vy = py - dy;

        const r = Math.sqrt(
          vx * vx + vy * vy
        );

        const influence =
          Math.exp(
            -(r * r) / (2 * radius * radius)
          ) * poke.strength;

        dx += vx * influence * 0.48;
        dy += vy * influence * 0.48;

        const ring =
          Math.exp(
            -Math.pow(r - radius * 0.85, 2) /
            (2 * Math.pow(radius * 0.20, 2))
          ) * poke.strength;

        dx -= vx * ring * 0.055;
        dy -= vy * ring * 0.055;
      }

      points[y][x] = {
        sx: u * sourceCanvas.width,
        sy: v * sourceCanvas.height,
        dx: centerX + dx,
        dy: centerY + dy
      };
    }
  }

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const p00 = points[y][x];
      const p10 = points[y][x + 1];
      const p01 = points[y + 1][x];
      const p11 = points[y + 1][x + 1];

      drawTriangle(
        sourceCanvas,
        [
          [p00.sx, p00.sy],
          [p10.sx, p10.sy],
          [p11.sx, p11.sy]
        ],
        [
          [p00.dx, p00.dy],
          [p10.dx, p10.dy],
          [p11.dx, p11.dy]
        ]
      );

      drawTriangle(
        sourceCanvas,
        [
          [p00.sx, p00.sy],
          [p11.sx, p11.sy],
          [p01.sx, p01.sy]
        ],
        [
          [p00.dx, p00.dy],
          [p11.dx, p11.dy],
          [p01.dx, p01.dy]
        ]
      );
    }
  }

  // 食指戳击的凹陷阴影

  if (
    allowPoke &&
    poke.strength > 0.01
  ) {
    const px =
      centerX + (poke.x - 0.5) * width;

    const py =
      centerY + (poke.y - 0.5) * height;

    const r = radius * poke.strength;

    ctx.save();

    const shadow = ctx.createRadialGradient(
      px, py, 1,
      px, py, r
    );

    shadow.addColorStop(
      0,
      "rgba(75,45,35,0.30)"
    );

    shadow.addColorStop(
      0.45,
      "rgba(95,60,45,0.16)"
    );

    shadow.addColorStop(
      1,
      "rgba(95,60,45,0)"
    );

    ctx.fillStyle = shadow;

    ctx.beginPath();

    ctx.ellipse(
      px,
      py,
      r,
      r * 0.78,
      0,
      0,
      Math.PI * 2
    );

    ctx.fill();

    ctx.strokeStyle =
      "rgba(255,255,255,0.40)";

    ctx.lineWidth = 2;

    ctx.beginPath();

    ctx.ellipse(
      px - r * 0.1,
      py - r * 0.1,
      r * 0.68,
      r * 0.45,
      0,
      Math.PI * 1.05,
      Math.PI * 1.85
    );

    ctx.stroke();

    ctx.restore();
  }
}

// =====================================
// 13. 小手光标
// =====================================

function drawHandCursor() {
  if (!handCursor.visible) return;

  handCursor.x = lerp(
    handCursor.x,
    handCursor.targetX,
    0.20
  );

  handCursor.y = lerp(
    handCursor.y,
    handCursor.targetY,
    0.20
  );

  if (toyDrawWidth && toyDrawHeight) {
    const dx =
      (handCursor.x - toy.x) /
      toyDrawWidth + 0.5;

    const dy =
      (handCursor.y - toy.y) /
      toyDrawHeight + 0.5;

    if (
      dx >= 0.02 && dx <= 0.98 &&
      dy >= 0.02 && dy <= 0.98
    ) {
      poke.x = dx;
      poke.y = dy;
    }
  }

  ctx.save();

  ctx.font = "42px Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 7;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 3;

  ctx.fillText(
    "👆",
    handCursor.x,
    handCursor.y + 17
  );

  ctx.shadowColor = "transparent";
  ctx.fillStyle = "#ffffff";

  ctx.beginPath();

  ctx.arc(
    handCursor.x,
    handCursor.y,
    3,
    0,
    Math.PI * 2
  );

  ctx.fill();

  ctx.restore();
}

// =====================================
// 14. 更新整体弹跳和戳击
// =====================================

function updateAnimation() {
  toy.squeeze = lerp(
    toy.squeeze,
    toy.targetSqueeze,
    toy.targetSqueeze > toy.squeeze
      ? 0.20
      : 0.12
  );

  poke.strength = lerp(
    poke.strength,
    poke.active ? 1 : 0,
    poke.active ? 0.28 : 0.10
  );

  if (
    !poke.active &&
    poke.strength < 0.005
  ) {
    poke.strength = 0;
  }

  toy.bounceY = 0;
  toy.bounceScaleX = 1;
  toy.bounceScaleY = 1;

  if (!bounce.active) return;

  const elapsed =
    performance.now() - bounce.startTime;

  const progress =
    elapsed / bounce.duration;

  if (progress >= 1) {
    bounce.active = false;
    return;
  }

  const fade = Math.exp(-elapsed / 260);
  const wave = Math.sin(elapsed / 55) * fade;

  toy.bounceY = -wave * 42;

  toy.bounceScaleY = 1 + wave * 0.18;
  toy.bounceScaleX = 1 - wave * 0.09;
}

// =====================================
// 15. 桌面与玩偶渲染
// =====================================

function draw() {
  ctx.clearRect(0, 0, W, H);

  if (
    desktopImage.complete &&
    desktopImage.naturalWidth > 0
  ) {
    ctx.drawImage(
      desktopImage,
      0,
      0,
      W,
      H
    );
  }

  updateAnimation();

  const centerX = W * 0.52;
  const centerY = H * 0.52;

  const waitingSize =
    Math.min(145, W * 0.22);

  const waitingX =
    W - waitingSize - 22;

  const waitingY = 22;

  const activeCanvas =
    activeIsSecond
      ? secondSpriteCanvas
      : spriteCanvas;

  const activeReady =
    activeIsSecond
      ? secondSpriteReady
      : spriteReady;

  const waitingCanvas =
    activeIsSecond
      ? spriteCanvas
      : secondSpriteCanvas;

  const waitingReady =
    activeIsSecond
      ? spriteReady
      : secondSpriteReady;

  if (swapAnimation) {
    const raw = clamp(
      (
        performance.now() -
        swapAnimation.start
      ) / swapAnimation.duration,
      0,
      1
    );

    const t =
      raw * raw * (3 - 2 * raw);

    const oldCenterX = centerX;
    const oldCenterY = centerY;

    const oldCornerX =
      waitingX + waitingSize / 2;

    const oldCornerY =
      waitingY + waitingSize / 2;

    // 右上角玩偶移动到中间

    if (waitingReady) {
      const small = waitingSize;

      const ratio =
        waitingCanvas.height /
        waitingCanvas.width;

      const x = lerp(
        oldCornerX,
        oldCenterX,
        t
      );

      const y = lerp(
        oldCornerY,
        oldCenterY,
        t
      );

      ctx.drawImage(
        waitingCanvas,
        x - small / 2,
        y - small * ratio / 2,
        small,
        small * ratio
      );
    }

    // 中间玩偶移动到右上角

    if (activeReady) {
      const size =
        Math.min(W * 0.45, 520);

      const ratio =
        activeCanvas.height /
        activeCanvas.width;

      const x = lerp(
        oldCenterX,
        oldCornerX,
        t
      );

      const y = lerp(
        oldCenterY,
        oldCornerY,
        t
      );

      ctx.drawImage(
        activeCanvas,
        x - size / 2,
        y - size * ratio / 2,
        size,
        size * ratio
      );
    }

    if (raw >= 1) {
      swapAnimation = null;
    }

  } else {
    // 绘制中间可以互动的捏捏

    if (activeReady) {
      const size =
        Math.min(W * 0.45, 520);

      const aspect =
        activeCanvas.height /
        activeCanvas.width;

      toyDrawWidth = size;
      toyDrawHeight = size * aspect;

      ctx.save();

      ctx.shadowColor =
        "rgba(65,45,35,0.12)";

      ctx.shadowBlur = 8;
      ctx.shadowOffsetX = 1;
      ctx.shadowOffsetY = 5;

      drawSquishy(
        activeCanvas,
        centerX,
        centerY,
        true
      );

      ctx.restore();
    }

    // 绘制右上角等待中的另一只捏捏

    if (waitingReady) {
      const aspect =
        waitingCanvas.height /
        waitingCanvas.width;

      ctx.save();

      ctx.globalAlpha = 0.96;

      ctx.drawImage(
        waitingCanvas,
        waitingX,
        waitingY,
        waitingSize,
        waitingSize * aspect
      );

      ctx.restore();

      // 右上角点击提示

      ctx.save();

      ctx.font = "12px sans-serif";
      ctx.textAlign = "center";

      ctx.fillStyle =
        "rgba(60,45,35,0.75)";

      ctx.fillText(
        "点击更换",
        waitingX + waitingSize / 2,
        waitingY + waitingSize * aspect + 17
      );

      ctx.restore();
    }
  }

  drawHandCursor();

  requestAnimationFrame(draw);
}

// =====================================
// 16. 启动
// =====================================

draw();