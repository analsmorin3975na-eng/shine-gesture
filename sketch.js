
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

desktopImage.src = "./desktop.png";
squishyImage.src = "./squishy-source.png";

let W = innerWidth;
let H = innerHeight;
let dpr = Math.min(devicePixelRatio || 1, 2);

let handLandmarker = null;
let cameraStarted = false;
let lastVideoTime = -1;
let lastDetectTime = 0;

const DETECT_INTERVAL = 50;

const spriteCanvas = document.createElement("canvas");
let spriteReady = false;

// =====================================
// 2. 玩偶状态
// =====================================

const toy = {
  x: W * 0.52,
  y: H * 0.52,
  scaleX: 1,
  scaleY: 1,
  squeeze: 0,
  wobble: 0
};

const poke = {
  active: false,
  x: 0.5,
  y: 0.5,
  strength: 0,
  targetStrength: 0,
  radius: 0.17
};

// 小手光标
const handCursor = {
  visible: false,
  initialized: false,
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0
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

// =====================================
// 4. 图片背景处理
// =====================================

function removeImageBackground(image) {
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

    return Math.sqrt(dr * dr + dg * dg + db * db) < 34;
  }

  function addPixel(x, y) {
    if (x < 0 || x >= w || y < 0 || y >= h) return;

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

  spriteCanvas.width = w;
  spriteCanvas.height = h;

  spriteCanvas.getContext("2d").drawImage(temp, 0, 0);

  spriteReady = true;
  statusText.textContent = "捏捏加载成功";
}

desktopImage.onerror = () => {
  statusText.textContent = "桌面图片加载失败，请检查 desktop.png";
};

squishyImage.onload = () => {
  removeImageBackground(squishyImage);
};

squishyImage.onerror = () => {
  statusText.textContent = "捏捏图片加载失败，请检查 squishy-source.png";
};

// =====================================
// 5. 基础计算
// =====================================

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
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
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );

    handLandmarker = await HandLandmarker.createFromOptions(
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

    const stream = await navigator.mediaDevices.getUserMedia({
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
    statusText.textContent = "请伸出食指戳一戳捏捏";

    detectHands();

  } catch (error) {
    console.error("摄像头启动失败：", error);

    statusText.textContent = "摄像头启动失败，请检查权限或网络";
    startButton.disabled = false;
  }
}

startButton.addEventListener("click", startCamera);

// 点击开始，进入捏捏交互页面
const enterButton = document.getElementById("enterButton");
const startPage = document.getElementById("startPage");

enterButton.addEventListener("click", () => {
  startPage.style.display = "none";

  // 自动启动摄像头
  startCamera();
});

// =====================================
// 7. 手部数据
// =====================================

function getHandState(hand) {
  const ratio =
    distance(hand[4], hand[8]) /
    Math.max(distance(hand[5], hand[17]), 0.001);

  const indexExtended =
    distance(hand[8], hand[0]) >
    distance(hand[6], hand[0]) * 1.12;

  return {
    hand,
    ratio,
    indexExtended
  };
}

// =====================================
// 8. 单指局部戳压
// =====================================

function handlePokeAtPosition(px, py) {
  const width = toyDrawWidth;
  const height = toyDrawHeight;

  if (!width || !height) return false;

  const dx = (px - toy.x) / width + 0.5;
  const dy = (py - toy.y) / height + 0.5;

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
// 9. 手势检测主循环
// =====================================

function detectHands() {
  if (!handLandmarker || video.readyState < 2) {
    handCursor.visible = false;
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

    const result = handLandmarker.detectForVideo(video, now);
    const hands = result.landmarks || [];
    const states = hands.map(getHandState);

    let foundIndex = false;
    let rawX = 0;
    let rawY = 0;

    for (const state of states) {
      if (!state.indexExtended) continue;

      const finger = state.hand[8];

      rawX = (1 - finger.x) * W;
      rawY = finger.y * H;

      foundIndex = true;
      break;
    }

    if (foundIndex) {
      // 第一次识别时直接定位，避免从左上角移动过来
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

      // 使用平滑后的光标位置判断戳击
      const poked = handlePokeAtPosition(
        handCursor.x,
        handCursor.y
      );

      if (!poked) {
        poke.active = false;
        poke.targetStrength = 0;
      }

      statusText.textContent = poked
        ? "戳到了！软软的凹陷..."
        : "移动小手，戳一戳捏捏";

    } else {
      handCursor.visible = false;
      handCursor.initialized = false;

      poke.active = false;
      poke.targetStrength = 0;

      statusText.textContent = states.length
        ? "请伸出食指"
        : "请把手放进摄像头画面";
    }
  }

  requestAnimationFrame(detectHands);
}

// =====================================
// 10. 网格三角形绘制
// =====================================

function drawTriangle(source, sourcePoints, targetPoints) {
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
    (u0 * (y1 - y2) +
     u1 * (y2 - y0) +
     u2 * (y0 - y1)) / den;

  const c =
    (u0 * (x2 - x1) +
     u1 * (x0 - x2) +
     u2 * (x1 - x0)) / den;

  const e =
    (u0 * (x1 * y2 - x2 * y1) +
     u1 * (x2 * y0 - x0 * y2) +
     u2 * (x0 * y1 - x1 * y0)) / den;

  const b =
    (v0 * (y1 - y2) +
     v1 * (y2 - y0) +
     v2 * (y0 - y1)) / den;

  const d =
    (v0 * (x2 - x1) +
     v1 * (x0 - x2) +
     v2 * (x1 - x0)) / den;

  const f =
    (v0 * (x1 * y2 - x2 * y1) +
     v1 * (x2 * y0 - x0 * y2) +
     v2 * (x0 * y1 - x1 * y0)) / den;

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
// 11. 绘制软胶玩偶
// =====================================

function drawSquishy() {
  if (!spriteReady) return;

  const cols = 12;
  const rows = 12;

  const width = toyDrawWidth;
  const height = toyDrawHeight;

  const points = [];

  const scaleX = 1;
  const scaleY = 1;

  const radius = Math.min(width, height) * poke.radius;

  for (let y = 0; y <= rows; y++) {
    points[y] = [];

    for (let x = 0; x <= cols; x++) {
      const u = x / cols;
      const v = y / rows;

      let dx = (u - 0.5) * width * scaleX;
      let dy = (v - 0.5) * height * scaleY;

      if (poke.strength > 0.01) {
        const px = (poke.x - 0.5) * width;
        const py = (poke.y - 0.5) * height;

        const vx = px - dx;
        const vy = py - dy;

        const r = Math.sqrt(vx * vx + vy * vy);

        const influence = Math.exp(
          -(r * r) / (2 * radius * radius)
        ) * poke.strength;

        dx += vx * influence * 0.48;
        dy += vy * influence * 0.48;

        const ring = Math.exp(
          -Math.pow(r - radius * 0.85, 2) /
          (2 * Math.pow(radius * 0.20, 2))
        ) * poke.strength;

        dx -= vx * ring * 0.055;
        dy -= vy * ring * 0.055;
      }

      points[y][x] = {
        sx: u * spriteCanvas.width,
        sy: v * spriteCanvas.height,
        dx: toy.x + dx,
        dy: toy.y + dy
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
        spriteCanvas,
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
        spriteCanvas,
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

  if (poke.strength > 0.01) {
    const px = toy.x + (poke.x - 0.5) * width;
    const py = toy.y + (poke.y - 0.5) * height;

    const r = radius * poke.strength;

    ctx.save();

    const shadow = ctx.createRadialGradient(
      px, py, 1,
      px, py, r
    );

    shadow.addColorStop(0, "rgba(75,45,35,0.30)");
    shadow.addColorStop(0.45, "rgba(95,60,45,0.16)");
    shadow.addColorStop(1, "rgba(95,60,45,0)");

    ctx.fillStyle = shadow;
    ctx.beginPath();
    ctx.ellipse(px, py, r, r * 0.78, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255,255,255,0.40)";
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
// 12. 小手光标
// =====================================

function drawHandCursor() {
  if (!handCursor.visible) return;

  // 适中速度平滑跟随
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

  // 使用光标当前平滑位置同步戳击位置
  if (toyDrawWidth && toyDrawHeight) {
    const dx = (handCursor.x - toy.x) / toyDrawWidth + 0.5;
    const dy = (handCursor.y - toy.y) / toyDrawHeight + 0.5;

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
// 13. 桌面与玩偶渲染
// =====================================

function draw() {
  ctx.clearRect(0, 0, W, H);

  if (desktopImage.complete && desktopImage.naturalWidth > 0) {
    ctx.drawImage(desktopImage, 0, 0, W, H);
  }

  toy.scaleX = 1;
  toy.scaleY = 1;
  toy.squeeze = 0;
  toy.wobble = 0;

  poke.strength = lerp(
    poke.strength,
    poke.active ? 1 : 0,
    poke.active ? 0.28 : 0.10
  );

  if (!poke.active && poke.strength < 0.005) {
    poke.strength = 0;
  }

  if (spriteReady) {
    // 放大捏捏：最大尺寸从 390 调整到 520
    const size = Math.min(W * 0.45, 520);

    const aspect = spriteCanvas.height / spriteCanvas.width;

    toyDrawWidth = size;
    toyDrawHeight = size * aspect;

    ctx.save();

    ctx.shadowColor = "rgba(65,45,35,0.12)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 5;

    drawSquishy();

    ctx.restore();
  }

  drawHandCursor();

  requestAnimationFrame(draw);
}

// =====================================
// 14. 启动
// =====================================

draw();
