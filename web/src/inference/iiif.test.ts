import { afterEach, describe, expect, it, vi } from "vitest";
import { iiifInfo, iiifInfoUrl, iiifRegionUrl, iiifScaledUrl, looksLikeIiifUrl, parseIiif } from "./iiif";

describe("looksLikeIiifUrl", () => {
  it("manifest.json / info.json / manifest を IIIF らしいと判定する", () => {
    expect(looksLikeIiifUrl("https://x.org/iiif/book/manifest.json")).toBe(true);
    expect(looksLikeIiifUrl("https://x.org/iiif/img/info.json")).toBe(true);
    expect(looksLikeIiifUrl("https://x.org/iiif/book/manifest")).toBe(true);
    expect(looksLikeIiifUrl("https://x.org/photo.jpg")).toBe(false);
  });
});

describe("parseIiif", () => {
  it("Presentation v2 マニフェストを解釈する", () => {
    const doc = parseIiif({
      "@context": "http://iiif.io/api/presentation/2/context.json",
      "@type": "sc:Manifest",
      label: "竹取物語",
      sequences: [
        {
          canvases: [
            {
              "@id": "https://x.org/canvas/1",
              label: "1",
              images: [
                {
                  resource: {
                    "@id": "https://x.org/iiif/p1/full/full/0/default.jpg",
                    service: {
                      "@context": "http://iiif.io/api/image/2/context.json",
                      "@id": "https://x.org/iiif/p1",
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(doc?.label).toBe("竹取物語");
    expect(doc?.pages).toHaveLength(1);
    expect(doc?.pages[0].id).toBe("https://x.org/canvas/1");
    expect(doc?.pages[0].imageUrl).toBe("https://x.org/iiif/p1/full/full/0/default.jpg");
    expect(doc?.pages[0].thumbUrl).toBe("https://x.org/iiif/p1/full/,160/0/default.jpg");
  });

  it("Presentation v3 マニフェストを解釈する", () => {
    const doc = parseIiif({
      "@context": "http://iiif.io/api/presentation/3/context.json",
      type: "Manifest",
      label: { ja: ["東寺百合文書"] },
      items: [
        {
          id: "https://x.org/canvas/1",
          type: "Canvas",
          label: { none: ["p. 1"] },
          items: [
            {
              type: "AnnotationPage",
              items: [
                {
                  type: "Annotation",
                  body: {
                    id: "https://x.org/iiif/p1/full/max/0/default.jpg",
                    type: "Image",
                    service: [{ id: "https://x.org/iiif/p1", type: "ImageService3" }],
                  },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(doc?.label).toBe("東寺百合文書");
    expect(doc?.pages[0].label).toBe("p. 1");
    expect(doc?.pages[0].imageUrl).toBe("https://x.org/iiif/p1/full/max/0/default.jpg");
  });

  it("Image API info.json を 1 ページとして解釈する", () => {
    const doc = parseIiif({
      "@context": "http://iiif.io/api/image/2/context.json",
      "@id": "https://x.org/iiif/p1",
      profile: "http://iiif.io/api/image/2/level2.json",
    });
    expect(doc?.pages).toHaveLength(1);
    expect(doc?.pages[0].imageUrl).toBe("https://x.org/iiif/p1/full/full/0/default.jpg");
  });

  it("IIIF でない JSON は null", () => {
    expect(parseIiif({ hello: "world" })).toBeNull();
    expect(parseIiif(null)).toBeNull();
  });
});

describe("iiifRegionUrl", () => {
  it("v3 (max) / v2 (full) どちらのフル画像 URL からも領域切り出し URL を作る", () => {
    expect(iiifRegionUrl("https://x.org/iiif/p1/full/max/0/default.jpg", [10, 20, 60, 90])).toBe(
      "https://x.org/iiif/p1/10,20,50,70/50,/0/default.jpg",
    );
    expect(iiifRegionUrl("https://x.org/iiif/p1/full/full/0/default.jpg", [10, 20, 60, 90])).toBe(
      "https://x.org/iiif/p1/10,20,50,70/50,/0/default.jpg",
    );
  });

  it("要求幅が小数でも整数にして渡す (小数の幅は IIIF サーバが受け付けない)", () => {
    // 史料編纂所の花押で実際に出た値。幅が 307.20000000000005 の URL は画像が返らなかった
    expect(iiifRegionUrl("https://x.org/iiif/p1/full/max/0/default.jpg", [433, 2118, 1024, 2300], 307.20000000000005))
      .toBe("https://x.org/iiif/p1/433,2118,591,182/307,/0/default.jpg");
  });

  it("要求幅は元の矩形幅を超えない (拡大して取り直さない)", () => {
    expect(iiifRegionUrl("https://x.org/iiif/p1/full/max/0/default.jpg", [0, 0, 400, 400], 200))
      .toBe("https://x.org/iiif/p1/0,0,400,400/200,/0/default.jpg");
    expect(iiifRegionUrl("https://x.org/iiif/p1/full/max/0/default.jpg", [0, 0, 40, 40], 200))
      .toBe("https://x.org/iiif/p1/0,0,40,40/40,/0/default.jpg");
  });

  it("配信側が縮めて返していた画像では、枠を原寸の画素に直して頼む", () => {
    // 史料編纂所: 原寸 7360 画素を full/full で 5000 画素に縮めて返す。枠は 5000 画素で記録されている
    expect(iiifRegionUrl("https://x.org/iiif/p1/full/full/0/default.jpg", [4225, 1003, 4344, 1124], 200, 7360 / 5000))
      .toBe("https://x.org/iiif/p1/6219,1476,175,179/175,/0/default.jpg");
  });

  it("IIIF Image API でない URL は null (呼び出し側は原寸を CSS で切り出す)", () => {
    expect(iiifRegionUrl("https://x.org/photo.jpg", [0, 0, 10, 10])).toBeNull();
    expect(iiifRegionUrl("https://x.org/iiif/p1/full/,160/0/default.jpg", [0, 0, 10, 10])).toBeNull();
  });

  it("潰れた矩形は null", () => {
    expect(iiifRegionUrl("https://x.org/iiif/p1/full/max/0/default.jpg", [10, 10, 10, 20])).toBeNull();
  });
});

describe("iiifInfo / iiifScaledUrl", () => {
  afterEach(() => vi.unstubAllGlobals());

  const info = (body: unknown) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body))));

  it("reads the native size and whether the server is level 0", async () => {
    info({ width: 49867, height: 39101, profile: ["http://iiif.io/api/image/2/level2.json", {}] });
    expect(await iiifInfo("https://a.example/iiif/2/x/full/full/0/default.jpg")).toEqual({
      width: 49867,
      height: 39101,
      level0: false,
    });
    info({ width: 30000, height: 20000, profile: "level0" });
    expect(await iiifInfo("https://b.example/iiif/3/y/full/max/0/default.jpg")).toMatchObject({ level0: true });
  });

  it("builds a scaled whole-image URL and the info.json URL", () => {
    expect(iiifScaledUrl("https://a.example/iiif/3/y/full/max/0/default.jpg", 6000.4)).toBe(
      "https://a.example/iiif/3/y/full/6000,/0/default.jpg",
    );
    expect(iiifInfoUrl("https://a.example/iiif/3/y/full/max/0/default.jpg")).toBe(
      "https://a.example/iiif/3/y/info.json",
    );
    expect(iiifScaledUrl("https://a.example/a.jpg", 100)).toBeNull();
  });
});
