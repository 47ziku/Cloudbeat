

const ALLOWED_ORIGIN = "https://47ziku.github.io";

export default {

  async fetch(request, env) {

    const origin = request.headers.get("Origin");

    const corsHeaders = {

      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,

      "Access-Control-Allow-Methods": "GET, OPTIONS",

      "Access-Control-Allow-Headers": "Content-Type",

      "Vary": "Origin"

    };

    if (origin !== ALLOWED_ORIGIN) {

      return new Response("Origen no autorizado", { status: 403 });

    }

    if (request.method === "OPTIONS") {

      return new Response(null, { headers: corsHeaders });

    }

    const url = new URL(request.url);

    

    // RESOLVER ENLACES CORTOS DE SOUNDCLOUD

    if (url.pathname === "/resolve-soundcloud") {

      if (request.method !== "GET") {

        return Response.json(

          { error: "Método no permitido" },

          { status: 405, headers: corsHeaders }

        );

      }

      const shortLink = url.searchParams.get("url");

      try {

        if (!shortLink) {

          throw new Error("Falta el enlace");

        }

        const shortUrl = new URL(shortLink);

        if (

          shortUrl.protocol !== "https:" ||

          shortUrl.hostname !== "on.soundcloud.com"

        ) {

          throw new Error("Enlace corto no válido");

        }

        const response = await fetch(shortUrl.href, {

          redirect: "follow"

        });

        const finalUrl = new URL(response.url);

        const allowedHosts = [

          "soundcloud.com",

          "www.soundcloud.com",

          "m.soundcloud.com"

        ];

        if (!allowedHosts.includes(finalUrl.hostname.toLowerCase())) {

          throw new Error("No se pudo resolver el enlace");

        }

        return Response.json(

          { url: "https://soundcloud.com" + finalUrl.pathname },

          { headers: corsHeaders }

        );

      } catch (error) {

        return Response.json(

          { error: "No se pudo resolver el enlace corto de SoundCloud" },

          { status: 400, headers: corsHeaders }

        );

      }

    }
    
    
    // SUGERENCIAS DE BÚSQUEDA DE YOUTUBE
    if (url.pathname === "/suggest") {

      if (request.method !== "GET") {
        return Response.json(
          { error: "Método no permitido" },
          { status: 405, headers: corsHeaders }
        );
      }

      const suggestionQuery = (url.searchParams.get("q") || "").trim();

      if (suggestionQuery.length < 2 || suggestionQuery.length > 100) {
        return Response.json(
          { suggestions: [] },
          { headers: corsHeaders }
        );
      }

      try {
        const suggestUrl = new URL(
          "https://suggestqueries.google.com/complete/search"
        );

        suggestUrl.search = new URLSearchParams({
          client: "firefox",
          ds: "yt",
          q: suggestionQuery
        }).toString();

        const response = await fetch(suggestUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0"
          }
        });

        if (!response.ok) {
          throw new Error("Servicio de sugerencias no disponible");
        }

        const data = await response.json();

        const suggestions = Array.isArray(data[1])
          ? data[1]
              .filter(item => typeof item === "string")
              .slice(0, 8)
          : [];

        return Response.json(
          { suggestions },
          { headers: corsHeaders }
        );

      } catch (error) {
        return Response.json(
          {
            suggestions: [],
            error: "No se pudieron obtener sugerencias"
          },
          { headers: corsHeaders }
        );
      }
    }

    
    if (!["/search", "/search-playlists", "/playlist-items", "/suggest"].includes(url.pathname)) {

      return new Response("CloudBeat YouTube API activa", {

        headers: corsHeaders

      });

    }

    if (request.method !== "GET") {

      return new Response("Método no permitido", {

        status: 405,

        headers: corsHeaders

      });

    }
    
    
    // OBTENER CANCIONES DE UNA LISTA DE YOUTUBE
    if (url.pathname === "/playlist-items") {

      const playlistId = url.searchParams.get("playlistId") || "";
      const pageToken = url.searchParams.get("pageToken") || "";

      if (!/^[a-zA-Z0-9_-]{5,100}$/.test(playlistId)) {
        return Response.json(
          { error: "ID de lista no válido" },
          { status: 400, headers: corsHeaders }
        );
      }

      if (!env.YOUTUBE_API_KEY) {
        return Response.json(
          { error: "Falta configurar la clave de YouTube" },
          { status: 500, headers: corsHeaders }
        );
      }

      const playlistUrl = new URL(
        "https://www.googleapis.com/youtube/v3/playlistItems"
      );

      playlistUrl.search = new URLSearchParams({
        part: "snippet,contentDetails",
        maxResults: "50",
        playlistId: playlistId,
        pageToken: pageToken,
        key: env.YOUTUBE_API_KEY
      }).toString();

      try {

        const pacificDate = new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/Los_Angeles",
          year: "numeric",
          month: "2-digit",
          day: "2-digit"
        }).format(new Date());

        const quotaKey = `youtube-search:${pacificDate}`;
        const quotaLimit = 90;

        const currentQuota = Number(
          await env.YOUTUBE_QUOTA.get(quotaKey) || "0"
        );

        if (currentQuota >= quotaLimit) {
          return Response.json(
            {
              error: "Límite diario de búsquedas alcanzado.",
              quotaUsed: currentQuota,
              quotaLimit
            },
            { status: 429, headers: corsHeaders }
          );
        }

        const quotaUsed = currentQuota + 1;

        await env.YOUTUBE_QUOTA.put(
          quotaKey,
          String(quotaUsed),
          { expirationTtl: 172800 }
        );

        const response = await fetch(playlistUrl);
        const data = await response.json();

        if (!response.ok) {
          return Response.json(
            { error: "No se pudieron cargar las canciones de la lista" },
            { status: 502, headers: corsHeaders }
          );
        }

        const results = (data.items || [])
          .map(item => {
            const snippet = item.snippet || {};

            return {
              videoId: item.contentDetails?.videoId ||
                       snippet.resourceId?.videoId || "",
              title: snippet.title || "Vídeo sin título",
              artist: snippet.videoOwnerChannelTitle ||
                      snippet.channelTitle || "",
              thumbnail: snippet.thumbnails?.medium?.url ||
                         snippet.thumbnails?.high?.url ||
                         snippet.thumbnails?.default?.url || ""
            };
          })
          .filter(item => item.videoId);

        return Response.json({
          results,
          nextPageToken: data.nextPageToken || null,
          quotaUsed,
          quotaLimit
        }, { headers: corsHeaders });

      } catch (error) {
        return Response.json(
          {
            error: "Error al cargar las canciones de la lista",
            detalle: error.message
          },
          { status: 500, headers: corsHeaders }
        );
      }
    }


    const query = (url.searchParams.get("q") || "").trim();

    if (query.length < 2 || query.length > 100) {

      return Response.json(

        { error: "Introduce una búsqueda de entre 2 y 100 caracteres" },

        { status: 400, headers: corsHeaders }

      );

    }

    if (!env.YOUTUBE_API_KEY) {

      return Response.json(

        { error: "Falta configurar la clave de YouTube" },

        { status: 500, headers: corsHeaders }

      );

    }

    const youtubeUrl = new URL(

      "https://www.googleapis.com/youtube/v3/search"

    );

    const pageToken = url.searchParams.get("pageToken") || "";

youtubeUrl.search = new URLSearchParams({

  part: "snippet",

  type: url.pathname === "/search-playlists" ? "playlist" : "video",

  ...(url.pathname === "/search" ? { videoCategoryId: "10" } : {}),

  regionCode: "ES",

  relevanceLanguage: "es",

  maxResults: "50",

  pageToken: pageToken,

  q: query,

  key: env.YOUTUBE_API_KEY

}).toString();

    try {

      const pacificDate = new Intl.DateTimeFormat("en-CA", {

        timeZone: "America/Los_Angeles",

        year: "numeric",

        month: "2-digit",

        day: "2-digit"

      }).format(new Date());

      const quotaKey = `youtube-search:${pacificDate}`;

      const quotaLimit = 90;

      const currentQuota = Number(

        await env.YOUTUBE_QUOTA.get(quotaKey) || "0"

      );

      if (currentQuota >= quotaLimit) {

        return Response.json(

          {

            error: "Límite diario de búsquedas alcanzado.",

            quotaUsed: currentQuota,

            quotaLimit

          },

          { status: 429, headers: corsHeaders }

        );

      }

      const quotaUsed = currentQuota + 1;

      await env.YOUTUBE_QUOTA.put(

        quotaKey,

        String(quotaUsed),

        { expirationTtl: 172800 }

      );

      const response = await fetch(youtubeUrl);

      const data = await response.json();

      if (!response.ok) {

        return Response.json(

          { error: "No se pudo completar la búsqueda en YouTube" },

          { status: 502, headers: corsHeaders }

        );

      }

      const results = (data.items || [])
  .filter(item => item.id?.videoId)
  .map(item => ({
    videoId: item.id.videoId,
    title: item.snippet.title,
    artist: item.snippet.channelTitle,
    thumbnail: item.snippet.thumbnails?.medium?.url ||
               item.snippet.thumbnails?.default?.url || ""
  }));

const playlists = (data.items || [])
  .filter(item => item.id?.playlistId)
  .map(item => ({
    playlistId: item.id.playlistId,
    title: item.snippet.title,
    artist: item.snippet.channelTitle,
    thumbnail: item.snippet.thumbnails?.medium?.url ||
               item.snippet.thumbnails?.default?.url || ""
  }));

const channels = (data.items || [])
  .filter(item => item.id?.channelId)
  .map(item => ({
    channelId: item.id.channelId,
    title: item.snippet.title,
    thumbnail: item.snippet.thumbnails?.medium?.url ||
               item.snippet.thumbnails?.default?.url || ""
  }));
        
      const getVideoPriority = (item) => {
        const title = item.title || "";
        const channel = item.artist || "";
        let score = 0;

        if (/\b(official music video|official video|official audio|video oficial|vídeo oficial|audio oficial)\b/i.test(title)) {
          score += 5;
        }

        if (/\bvevo\b/i.test(channel)) {
          score += 3;
        }

        if (/\btopic\b/i.test(channel)) {
          score += 2;
        }

        if (/\b(remix|cover|karaoke|nightcore|sped up|slowed|live|en directo)\b/i.test(title)) {
          score -= 2;
        }

        return score;
      };

      results.sort((a, b) => getVideoPriority(b) - getVideoPriority(a));
      
      
      const normalizeTitle = (title) => {
        return (title || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/\b(official music video|official video|official audio|video oficial|audio oficial|hd|4k)\b/gi, " ")
          .replace(/[^\p{L}\p{N}]+/gu, " ")
          .trim()
          .replace(/\s+/g, " ");
      };

      const seenTitles = new Set();

      const uniqueResults = results.filter(item => {
        const key = normalizeTitle(item.title) + "|" + (item.artist || "").toLowerCase().trim();

        if (!key || seenTitles.has(key)) {
          return false;
        }

        seenTitles.add(key);
        return true;
      });


      return Response.json(

  {

  results: url.pathname === "/search-playlists" ? playlists : uniqueResults,

  nextPageToken: data.nextPageToken || null,

  quotaUsed,

  quotaLimit

},

  { headers: corsHeaders }

);

    } catch (error) {

      return Response.json(

        {

          error: "Error al conectar con YouTube",

          detalle: error.message

        },

        { status: 500, headers: corsHeaders }

      );

    }

  }

};
