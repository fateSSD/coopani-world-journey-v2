import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveImageBackend, presetDefaults, presetLabel } from '../src/image-backend.ts';
import { shootPhoto, geminiAspectRatioOf, firstImage } from '../src/photo.ts';
import { photoMethods } from '../src/world-photo.ts';

// 1x1 合法 PNG 字节
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_REF_URI = `data:image/png;base64,${TINY_PNG_B64}`;

describe('journey Gemini 原生出图协议', () => {
  it('resolveImageBackend 识别 gemini 预设与自定义中转地址', () => {
    const def = presetDefaults('gemini');
    assert.ok(def);
    assert.equal(def.api, 'https://generativelanguage.googleapis.com');
    assert.equal(def.model, 'gemini-2.5-flash-image');
    assert.match(presetLabel('gemini'), /Gemini/);

    const b1 = resolveImageBackend({ imageProtocol: 'openai', imagePreset: 'gemini' });
    assert.equal(b1.protocol, 'gemini');
    assert.equal(b1.api, 'https://generativelanguage.googleapis.com');
    assert.equal(b1.model, 'gemini-2.5-flash-image');

    // 从豆包切到 gemini 时自动丢弃豆包旧地址/旧模型
    const b2 = resolveImageBackend({
      imageProtocol: 'openai',
      imagePreset: 'gemini',
      imageApi: 'https://ark.cn-beijing.volces.com/api/v3',
      imageModel: 'doubao-seedream-5-0-260128',
    });
    assert.equal(b2.protocol, 'gemini');
    assert.equal(b2.api, 'https://generativelanguage.googleapis.com');
    assert.equal(b2.model, 'gemini-2.5-flash-image');

    // 自定义中转站直填 :generateContent 也自动识别为 gemini
    const b3 = resolveImageBackend({
      imageProtocol: 'openai',
      imagePreset: 'custom',
      imageApi: 'https://my-hk-relay.example.com/v1beta/models/gemini-3.1-flash-image:generateContent',
    });
    assert.equal(b3.protocol, 'gemini');
  });

  it('geminiAspectRatioOf 正确映射尺寸与比例', () => {
    assert.equal(geminiAspectRatioOf('1024x1024'), '1:1');
    assert.equal(geminiAspectRatioOf('1664x928'), '16:9');
    assert.equal(geminiAspectRatioOf('1024x1536'), '2:3');
    assert.equal(geminiAspectRatioOf('3:4'), '3:4');
  });

  it('firstImage 支持 camelCase inlineData 与 snake_case inline_data', () => {
    const a = firstImage({
      candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }] } }],
    });
    assert.equal(a?.b64_json, TINY_PNG_B64);

    const b = firstImage({
      candidates: [{ content: { parts: [{ inline_data: { mime_type: 'image/png', data: TINY_PNG_B64 } }] } }],
    });
    assert.equal(b?.b64_json, TINY_PNG_B64);
  });

  it('shootPhoto 走 Gemini REST（x-goog-api-key / inlineData 参考图 / aspectRatio / 400 降级）', async () => {
    const calls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}'));
      calls.push({ url: String(url), headers: init?.headers ?? {}, body: parsed });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'Invalid JSON payload: Unknown name "imageConfig"' } }), { status: 400 });
      }
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [
              { text: 'generated' },
              { inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } },
            ],
          },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    try {
      const res = await shootPhoto({
        protocol: 'gemini',
        api: 'https://generativelanguage.googleapis.com',
        key: 'AIza-test-key',
        model: 'gemini-2.5-flash-image',
        size: '1664x928',
        prompt: 'rainy alley in Hong Kong',
        refs: [TINY_REF_URI],
      });
      assert.equal(res.mime, 'image/png');
      assert.ok(res.bytes.length > 0);
      assert.equal(calls.length, 2);
      assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent');
      assert.equal(calls[0].headers['x-goog-api-key'], 'AIza-test-key');
      assert.equal(calls[0].headers.authorization, undefined);
      assert.equal(calls[0].body.generationConfig.imageConfig.aspectRatio, '16:9');
      assert.equal(calls[0].body.contents[0].parts[0].inlineData.mimeType, 'image/png');
      // 第一次因 imageConfig 报 400 后，第二次剥离 imageConfig 且保留参考图成功
      assert.equal(calls[1].body.generationConfig.imageConfig, undefined);
      assert.equal(calls[1].body.contents[0].parts.length, 2);
      assert.equal(res.refsDropped, undefined);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('world-photo 对 Gemini 放行参考图且默认不裁水印，saveImageSettings 放行 gemini 协议', async () => {
    const fakeSelf = { cfg: { imagePreset: 'gemini' } };
    const backend = { protocol: 'gemini', api: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash-image' };
    assert.equal(photoMethods.refsAllowedBackend.call(fakeSelf, backend), true);
    assert.equal(photoMethods.noWatermarkBackend.call(fakeSelf, backend), true);

    const { webUiMethods } = await import('../src/world-webui.ts');
    const fakeUi = {
      cfg: { imageProtocol: 'openai', imagePreset: 'custom' },
      opts: {},
      log: { warn: () => {}, info: () => {} },
      imageSettingsSnapshot: () => ({ ok: true }),
    };
    const saved = webUiMethods.saveImageSettings.call(fakeUi, { imageProtocol: 'gemini', imagePreset: 'gemini' });
    assert.ok(saved);
    assert.equal(fakeUi.cfg.imageProtocol, 'gemini');
    assert.equal(fakeUi.cfg.imagePreset, 'gemini');
  });
});
