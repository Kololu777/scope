const covers = {
  a: {
    title: ["Beyond the", "ordinary."],
    photo: "dusk.jpg",
    alt: "A shooting star above the blue silhouette of a snowy mountain",
    category: "The night issue",
    region: "After dark",
    story: [
      "The last light has slipped from the valley floor. Above the treeline, the snow holds its blue for a little longer as the first stars appear.",
      "We sit on a flat stone and let our eyes adjust. For a few seconds a thin streak crosses the ridge. By the time someone points, the sky is still again.",
    ],
  },
  b: {
    title: ["A slower", "ascent."],
    photo: "lake.jpg",
    alt: "Rowboats on a turquoise lake surrounded by mountains",
    category: "Notes from the shore",
    region: "Lakeside journal",
    story: [
      "We meant to reach the pass by noon. At the edge of the lake a rowboat turns on its tether, and the plan begins to seem less important.",
      "The compass stays in a pocket. We follow the waterline until the trail bends uphill, watching the reflection of the ridge turn silver behind us.",
    ],
  },
  c: {
    title: ["The quiet", "between."],
    photo: "valley.jpg",
    alt: "A boathouse beneath forested mountain slopes and low clouds",
    category: "From the field",
    region: "The forest issue",
    story: [
      "A cloud lifts from the slope in strips. On the opposite bank, the trees appear one by one, each of them repeated in the water.",
      "There is a small wooden house at the edge of the shore. We pause there for the sound of the stream, hidden in the forest behind us.",
    ],
  },
  d: {
    title: ["Chasing", "last light."],
    photo: "gold.jpg",
    alt: "A golden sun sinking above overlapping mountain ridgelines",
    category: "The light issue",
    region: "Western horizons",
    story: [
      "From the saddle, the ridges stretch out in overlapping bands. The closest is almost black. Beyond it, each hillside takes on a little more of the evening sky.",
      "We stay until the last glowing strip of gold disappears. On the way down, the stones are still holding the warmth of the afternoon.",
    ],
  },
};

const requestedVariant = new URLSearchParams(location.search).get("variant");
const variant = Object.hasOwn(covers, requestedVariant) ? requestedVariant : "a";
const cover = covers[variant];
document.documentElement.dataset.variant = variant;

const elements = {
  "first-line": cover.title[0],
  "second-line": cover.title[1],
  "story-title": cover.title.join(" "),
  category: cover.category,
  region: cover.region,
  "story-intro": cover.story[0],
  "story-end": cover.story[1],
};
for (const [id, value] of Object.entries(elements)) {
  document.getElementById(id).textContent = value;
}

const photo = document.getElementById("cover-img");
photo.src = "./photos/" + cover.photo;
photo.alt = cover.alt;
document.title = cover.title.join(" ") + " — Alpine Journal";
