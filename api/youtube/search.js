module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const query = String(req.query?.q || '').trim();
  const key = process.env.YOUTUBE_API_KEY;
  if (!query) return res.status(400).json({ error: 'Enter a search term.' });
  if (!key) return res.status(503).json({ error: 'YouTube API key is not configured.', setupRequired: true });

  try {
    const params = new URLSearchParams({ key, part: 'snippet', type: 'video', maxResults: '20', videoEmbeddable: 'true', videoSyndicated: 'true', q: query + ' karaoke' });
    const response = await fetch('https://www.googleapis.com/youtube/v3/search?' + params);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || 'YouTube search failed.');
    const results = (data.items || []).map(item => ({
      videoId: item.id.videoId,
      title: item.snippet.title,
      channelTitle: item.snippet.channelTitle,
      thumbnailUrl: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url
    }));
    return res.status(200).json({ results });
  } catch (error) {
    return res.status(502).json({ error: error.message || 'Unable to search YouTube.' });
  }
};
