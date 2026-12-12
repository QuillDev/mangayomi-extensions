const mangayomiSources = [{
    "name": "EZTV",
    "lang": "all",
    "baseUrl": "https://eztvx.to",
    "apiUrl": "",
    "iconUrl": "https://raw.githubusercontent.com/QuillDev/mangayomi-extensions/main/javascript/icon/all.eztv.png",
    "typeSource": "torrent",
    "isManga": false,
    "itemType": 1,
    "version": "0.1.0",
    "pkgPath": "anime/src/all/eztv.js"
}];

// EZTV's API answers search only by IMDb id: its search_string filter is broken
// and returns the newest torrents whatever it is given. So a search first asks
// Stremio's Cinemeta catalog for the show's IMDb id (series, then movies), then
// lists that id's torrents. Each torrent is one result; its single "episode" is
// the torrent's magnet, the shape Nanime's Nyaa source already downloads through.
class DefaultExtension extends MProvider {
    constructor() {
        super();
        this.client = new Client();
    }

    getBaseUrl() {
        const domain = (new SharedPreferences().get("domain_url") || "").trim();
        const base = domain === "" ? this.source.baseUrl : domain;
        return base.endsWith("/") ? base.slice(0, -1) : base;
    }

    async getJson(url) {
        const res = await this.client.get(url);
        if (res.statusCode !== 200) throw new Error(`${url} answered ${res.statusCode}`);
        return JSON.parse(res.body);
    }

    /** The IMDb id (no `tt`) Cinemeta gives for a title, looked up in a cache first. */
    async imdbId(query) {
        const prefs = new SharedPreferences();
        const cache = JSON.parse(prefs.getString("imdb_ids", "{}"));
        const key = query.trim().toLowerCase();
        if (typeof cache[key] === "string") return cache[key];
        let id = "";
        for (const kind of ["series", "movie"]) {
            try {
                const catalog = await this.getJson(`https://v3-cinemeta.strem.io/catalog/${kind}/top/search=${encodeURIComponent(query)}.json`);
                const metas = Array.isArray(catalog.metas) ? catalog.metas : [];
                const wanted = key.replace(/[^a-z0-9]/g, "");
                const match = metas.find((meta) => String(meta.name || "").toLowerCase().replace(/[^a-z0-9]/g, "") === wanted)
                    ?? metas.find((meta) => String(meta.name || "").toLowerCase().replace(/[^a-z0-9]/g, "").startsWith(wanted))
                    ?? metas[0];
                if (match && typeof match.imdb_id === "string" && match.imdb_id.startsWith("tt")) {
                    id = match.imdb_id.slice(2);
                    break;
                }
            } catch {
                // No match in this catalog, or Cinemeta is down: try the next one.
            }
        }
        if (id !== "") {
            const kept = Object.keys(cache).slice(-40);
            const trimmed = {};
            for (const old of kept) trimmed[old] = cache[old];
            trimmed[key] = id;
            prefs.setString("imdb_ids", JSON.stringify(trimmed));
        }
        return id;
    }

    /** `1.4 GB`-style sizes from the API's byte counts. */
    size(bytes) {
        const value = Number(bytes);
        if (!Number.isFinite(value) || value <= 0) return "";
        const units = [["GB", 1024 * 1024 * 1024], ["MB", 1024 * 1024]];
        for (const [unit, scale] of units) {
            if (value >= scale) return `${(value / scale).toFixed(1)} ${unit}`;
        }
        return `${Math.round(value / 1024)} KB`;
    }

    torrents(data) {
        return Array.isArray(data?.torrents) ? data.torrents : [];
    }

    row(torrent) {
        const magnet = String(torrent.magnet_url || "");
        if (magnet === "" || !magnet.startsWith("magnet:")) return null;
        const name = String(torrent.filename || torrent.title || "").trim();
        const parts = [this.size(torrent.size_bytes), `${torrent.seeds ?? 0} seeders`].filter((part) => part !== "");
        return { name, link: magnet, description: parts.join(" · ") };
    }

    page(list) {
        const rows = list.map((torrent) => this.row(torrent)).filter((row) => row !== null);
        return { list: rows, hasNextPage: false };
    }

    async byImdb(imdbId, page) {
        return this.page(this.torrents(await this.getJson(`${this.getBaseUrl()}/api/get-torrents?imdb_id=${encodeURIComponent(imdbId)}&limit=100&page=${page}`)));
    }

    async search(query, page) {
        const id = await this.imdbId(query);
        if (id !== "") {
            const found = await this.byImdb(id, page);
            if (found.list.length > 0) return found;
        }
        // The mirror may fix its text search one day; keep it as the fallback.
        return { list: [], hasNextPage: false };
    }

    getPopular(page) {
        return this.search("peacemaker", page);
    }

    async getLatestUpdates(page) {
        return this.page(this.torrents(await this.getJson(`${this.getBaseUrl()}/api/get-torrents?limit=100&page=${page}`)));
    }

    async getDetail(url) {
        const magnet = String(url || "");
        const name = magnet.substringBetween("dn=", "&").replace(/\+/g, " ").trim() || "Torrent";
        return {
            name: decodeURIComponent(name),
            description: "",
            episodes: [{ name: "Torrent", url: magnet }],
        };
    }

    async getVideoList(url) {
        return [{ url, originalUrl: url, quality: "" }];
    }

    getSourcePreferences() {
        return [
            {
                key: "domain_url",
                editTextPreference: { title: "Site address", summary: "", value: "https://eztvx.to", dialogTitle: "URL", dialogMessage: "" },
            },
        ];
    }
}
