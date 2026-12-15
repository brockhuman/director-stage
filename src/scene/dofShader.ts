import * as THREE from 'three';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform float uNear;
  uniform float uFar;
  uniform float uFocalLengthMm;
  uniform float uTStop;
  uniform float uFocusDistanceFt;
  uniform float uSensorHeightMm;
  uniform vec2 uResolution;
  uniform float uDofEnabled;
  uniform float uFocusPeaking;

  varying vec2 vUv;

  const float FT_TO_MM = 304.8;
  const int SAMPLES = 24;
  const float GOLDEN_ANGLE = 2.39996323;

  float linearizeDepthFt(float d) {
    float ndc = d * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / (uFar + uNear - ndc * (uFar - uNear));
  }

  float computeCocUvRadius(float depthFt) {
    float f = max(8.0, uFocalLengthMm);
    float N = max(1.0, uTStop);
    float focusMm = max(f + 10.0, uFocusDistanceFt * FT_TO_MM);
    float zMm = max(10.0, depthFt * FT_TO_MM);
    float cocMm = abs((f * f * (focusMm - zMm)) / (N * zMm * (focusMm - f)));
    // Normalize CoC against sensor height; apply a gentle perceptual cinematic scale so 85mm T1.4 melts cleanly
    float radius = (cocMm / max(1.0, uSensorHeightMm)) * 1.15;
    return clamp(radius, 0.0, 0.036);
  }

  float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  vec3 acesToneMap(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    float centerDepthRaw = texture2D(tDepth, vUv).r;
    float centerDepthFt = linearizeDepthFt(centerDepthRaw);
    vec4 centerColor = texture2D(tColor, vUv);

    vec3 accum = centerColor.rgb;
    float centerRadius = computeCocUvRadius(centerDepthFt);

    if (uDofEnabled > 0.5 && centerRadius > 0.0005) {
      float aspect = uResolution.x / max(1.0, uResolution.y);
      vec2 aspectScale = vec2(1.0 / aspect, 1.0);
      vec3 sumColor = centerColor.rgb;
      float totalWeight = 1.0;

      for (int i = 0; i < SAMPLES; i++) {
        float fi = float(i);
        float r = sqrt((fi + 0.5) / float(SAMPLES)) * centerRadius;
        float theta = fi * GOLDEN_ANGLE;
        vec2 offset = vec2(cos(theta), sin(theta)) * r * aspectScale;
        vec2 sampleUv = clamp(vUv + offset, vec2(0.001), vec2(0.999));

        float sampleDepthFt = linearizeDepthFt(texture2D(tDepth, sampleUv).r);
        float sampleRadius = computeCocUvRadius(sampleDepthFt);

        // Protect sharp foreground silhouettes from bleeding onto blurry background
        float weight = 1.0;
        if (sampleDepthFt < centerDepthFt - 0.15) {
          weight = clamp(sampleRadius / max(0.0004, centerRadius), 0.12, 1.0);
        }

        sumColor += texture2D(tColor, sampleUv).rgb * weight;
        totalWeight += weight;
      }
      accum = sumColor / totalWeight;
    }

    // Optional Cinema Focus Peaking (highlights crisp edges right inside the focal plane)
    if (uFocusPeaking > 0.5 && centerRadius < 0.0022) {
      vec2 texel = 1.5 / max(vec2(1.0), uResolution);
      float gx = luma(texture2D(tColor, vUv + vec2(texel.x, 0.0)).rgb) -
                 luma(texture2D(tColor, vUv - vec2(texel.x, 0.0)).rgb);
      float gy = luma(texture2D(tColor, vUv + vec2(0.0, texel.y)).rgb) -
                 luma(texture2D(tColor, vUv - vec2(0.0, texel.y)).rgb);
      float edge = sqrt(gx * gx + gy * gy);
      if (edge > 0.055) {
        accum = mix(accum, vec3(0.18, 0.92, 0.72), 0.75);
      }
    }

    // Match Pass 1 ACESFilmicToneMapping + sRGB output encoding
    vec3 mapped = acesToneMap(accum);
    vec3 srgb = pow(mapped, vec3(1.0 / 2.2));
    gl_FragColor = vec4(srgb, 1.0);
  }
`;

export function createDofShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null },
      tDepth: { value: null },
      uNear: { value: 0.25 },
      uFar: { value: 120.0 },
      uFocalLengthMm: { value: 35.0 },
      uTStop: { value: 2.0 },
      uFocusDistanceFt: { value: 10.9 },
      uSensorHeightMm: { value: 24.0 },
      uResolution: { value: new THREE.Vector2(800, 600) },
      uDofEnabled: { value: 1.0 },
      uFocusPeaking: { value: 0.0 },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
  });
}
