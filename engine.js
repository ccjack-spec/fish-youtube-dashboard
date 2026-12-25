(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DashboardEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function normalizeCategory(category) {
    if (category === "lure" || category === "non_lure") {
      return category;
    }
    return "all";
  }

  function normalizeShorts(isShorts) {
    if (isShorts === "shorts" || isShorts === "non_shorts") {
      return isShorts;
    }
    return "all";
  }

  function monthToDateRange(monthText) {
    var parts = String(monthText).split("-");
    var year = parts[0];
    var month = parts[1];
    var start = year + "-" + month + "-01";
    var yearInt = parseInt(year, 10);
    var monthInt = parseInt(month, 10);
    var end;
    if (monthInt === 12) {
      end = String(yearInt + 1).padStart(4, "0") + "-01-01";
    } else {
      end = String(yearInt).padStart(4, "0") + "-" + String(monthInt + 1).padStart(2, "0") + "-01";
    }
    return [start, end];
  }

  function normalizeMonthRange(startMonth, endMonth) {
    if (startMonth <= endMonth) {
      return [startMonth, endMonth];
    }
    return [endMonth, startMonth];
  }

  function compareTextAsc(a, b) {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  }

  function roundHalfToEven(value) {
    // 盡量與 Python/PostgreSQL round() 行為一致
    return Math.round(value);
  }

  function DashboardStore(payload) {
    this.latestDataDate = payload.latest_data_date || null;
    this.latestStatisticsDate = payload.latest_statistics_date || null;
    this.channels = Array.isArray(payload.channels) ? payload.channels : [];
    this.stats = Array.isArray(payload.stats) ? payload.stats : [];
    this.videos = Array.isArray(payload.videos) ? payload.videos : [];

    this.channelIndexById = new Map();
    for (var i = 0; i < this.channels.length; i++) {
      this.channelIndexById.set(this.channels[i][0], i);
    }

    this.channelHasShorts = new Uint8Array(this.channels.length);
    this.channelHasNonShorts = new Uint8Array(this.channels.length);
    for (var v = 0; v < this.videos.length; v++) {
      var video = this.videos[v];
      var cIdx = video[0];
      if (video[6] === 1) {
        this.channelHasShorts[cIdx] = 1;
      } else {
        this.channelHasNonShorts[cIdx] = 1;
      }
    }

    this.controls = this._buildControls();
  }

  DashboardStore.prototype._buildControls = function () {
    var monthSet = new Set();
    for (var s = 0; s < this.stats.length; s++) {
      var d = this.stats[s][0];
      if (d && d.length >= 7) {
        monthSet.add(d.slice(0, 7));
      }
    }
    for (var v = 0; v < this.videos.length; v++) {
      var pd = this.videos[v][2];
      if (pd && pd.length >= 7) {
        monthSet.add(pd.slice(0, 7));
      }
    }

    var availableMonths = Array.from(monthSet).sort(compareTextAsc);
    if (availableMonths.length === 0) {
      throw new Error("目前沒有可用的月份資料。");
    }

    var yearSet = new Set();
    for (var i = 0; i < availableMonths.length; i++) {
      yearSet.add(availableMonths[i].slice(0, 4));
    }
    var years = Array.from(yearSet).sort(compareTextAsc);

    var latestMonth = availableMonths[availableMonths.length - 1];
    var defaultRangeEnd = availableMonths.length > 1
      ? availableMonths[availableMonths.length - 2]
      : latestMonth;
    var endIdx = availableMonths.indexOf(defaultRangeEnd);
    var defaultRangeStart = availableMonths[Math.max(0, endIdx - 11)];

    var availableMonthsByYear = {};
    for (var y = 0; y < years.length; y++) {
      var yr = years[y];
      availableMonthsByYear[yr] = [];
      for (var m = 0; m < availableMonths.length; m++) {
        if (availableMonths[m].slice(0, 4) === yr) {
          availableMonthsByYear[yr].push(availableMonths[m].slice(5, 7));
        }
      }
    }

    var monthNumbers = [];
    for (var n = 1; n <= 12; n++) {
      monthNumbers.push(String(n).padStart(2, "0"));
    }

    return {
      available_months: availableMonths,
      available_years: years,
      available_month_numbers: monthNumbers,
      available_months_by_year: availableMonthsByYear,
      default_range_start: defaultRangeStart,
      default_range_end: defaultRangeEnd,
      default_ytd_year: defaultRangeEnd.slice(0, 4),
      default_ytd_month: defaultRangeEnd.slice(5, 7),
    };
  };

  DashboardStore.prototype._matchesCategory = function (cIdx, category) {
    if (category === "all") return true;
    var isLure = this.channels[cIdx][2] === 1;
    return category === "lure" ? isLure : !isLure;
  };

  DashboardStore.prototype._matchesShorts = function (isShortsFlag, shortsVal) {
    if (shortsVal === "all") return true;
    return shortsVal === "shorts" ? isShortsFlag === 1 : isShortsFlag === 0;
  };

  DashboardStore.prototype._getActiveChannelsInRange = function (startDate, endDateExclusive, shortsVal) {
    if (shortsVal === "all") {
      return null;
    }
    var mask = new Uint8Array(this.channels.length);
    var wantShorts = shortsVal === "shorts" ? 1 : 0;
    for (var v = 0; v < this.videos.length; v++) {
      var video = this.videos[v];
      var pd = video[2];
      if (pd >= startDate && pd < endDateExclusive && video[6] === wantShorts) {
        mask[video[0]] = 1;
      }
    }
    return mask;
  };

  DashboardStore.prototype.getStatisticsControls = function () {
    return this.controls;
  };

  DashboardStore.prototype.getChannels = function (options) {
    options = options || {};
    var category = normalizeCategory(options.category);
    var shortsVal = normalizeShorts(options.is_shorts);

    var rows = [];
    for (var i = 0; i < this.channels.length; i++) {
      var ch = this.channels[i];
      if (ch[3] !== 1) continue;
      if (!this._matchesCategory(i, category)) continue;
      if (shortsVal === "shorts" && this.channelHasShorts[i] !== 1) continue;
      if (shortsVal === "non_shorts" && this.channelHasNonShorts[i] !== 1) continue;
      rows.push({
        channel_id: ch[0],
        channel_name: ch[1] || ch[0],
      });
    }

    rows.sort(function (a, b) {
      return compareTextAsc(a.channel_name, b.channel_name);
    });

    return { channels: rows };
  };

  DashboardStore.prototype._computeTopChannels = function (startDate, endDateExclusive, category, shortsVal) {
    var sums = new Map();
    var counts = new Map();

    for (var v = 0; v < this.videos.length; v++) {
      var video = this.videos[v];
      var pd = video[2];
      if (!pd || pd < startDate || pd >= endDateExclusive) continue;
      var cIdx = video[0];
      if (!this._matchesCategory(cIdx, category)) continue;
      if (!this._matchesShorts(video[6], shortsVal)) continue;
      sums.set(cIdx, (sums.get(cIdx) || 0) + video[3]);
      counts.set(cIdx, (counts.get(cIdx) || 0) + 1);
    }

    var rows = [];
    var self = this;
    sums.forEach(function (sumViews, cIdx) {
      var ch = self.channels[cIdx];
      rows.push({
        channel_id: ch[0],
        label: ch[1] || ch[0],
        value: roundHalfToEven(sumViews / counts.get(cIdx)),
      });
    });

    rows.sort(function (a, b) {
      if (b.value !== a.value) return b.value - a.value;
      return compareTextAsc(a.label, b.label);
    });

    return rows;
  };

  DashboardStore.prototype._computeTopSubscribers = function (startDate, endDateExclusive, category, activeMask) {
    var latestEntries = null;
    for (var s = this.stats.length - 1; s >= 0; s--) {
      var snap = this.stats[s];
      var d = snap[0];
      if (d < startDate || d >= endDateExclusive) continue;
      var entries = snap[1];
      var hasMatch = false;
      for (var e = 0; e < entries.length; e++) {
        if (this._matchesCategory(entries[e][0], category)) {
          hasMatch = true;
          break;
        }
      }
      if (hasMatch) {
        latestEntries = entries;
        break;
      }
    }

    if (!latestEntries) {
      return [];
    }

    var rows = [];
    for (var i = 0; i < latestEntries.length; i++) {
      var cIdx = latestEntries[i][0];
      var subCount = latestEntries[i][1];
      if (!this._matchesCategory(cIdx, category)) continue;
      if (activeMask && activeMask[cIdx] !== 1) continue;
      var ch = this.channels[cIdx];
      rows.push({
        channel_id: ch[0],
        label: ch[1] || ch[0],
        value: subCount || 0,
      });
    }

    rows.sort(function (a, b) {
      if (b.value !== a.value) return b.value - a.value;
      return compareTextAsc(a.label, b.label);
    });

    return rows;
  };

  DashboardStore.prototype._computeFastestGrowth = function (startDate, endDateExclusive, category, activeMask) {
    var count = this.channels.length;
    var hasStart = new Uint8Array(count);
    var hasEnd = new Uint8Array(count);
    var startSnap = new Float64Array(count);
    var endSnap = new Float64Array(count);

    for (var s = 0; s < this.stats.length; s++) {
      var snap = this.stats[s];
      var d = snap[0];
      if (d >= endDateExclusive) break;
      var isBeforeStart = d < startDate;
      var entries = snap[1];
      for (var e = 0; e < entries.length; e++) {
        var cIdx = entries[e][0];
        var sub = entries[e][1] || 0;
        if (isBeforeStart) {
          startSnap[cIdx] = sub;
          hasStart[cIdx] = 1;
        }
        endSnap[cIdx] = sub;
        hasEnd[cIdx] = 1;
      }
    }

    var rows = [];
    for (var i = 0; i < count; i++) {
      if (!hasStart[i] || !hasEnd[i]) continue;
      var startSub = startSnap[i];
      var endSub = endSnap[i];
      if (startSub <= 0 || endSub < startSub) continue;
      if (!this._matchesCategory(i, category)) continue;
      if (activeMask && activeMask[i] !== 1) continue;

      var diff = endSub - startSub;
      var raw = (diff * 100.0) / startSub;
      var ch = this.channels[i];
      rows.push({
        channel_id: ch[0],
        label: ch[1] || ch[0],
        rawValue: raw,
        diff: diff,
      });
    }

    rows.sort(function (a, b) {
      if (b.rawValue !== a.rawValue) return b.rawValue - a.rawValue;
      if (b.diff !== a.diff) return b.diff - a.diff;
      return compareTextAsc(a.label, b.label);
    });

    return rows.map(function (item) {
      return {
        channel_id: item.channel_id,
        label: item.label,
        value: Number(item.rawValue.toFixed(2)),
        value_label: item.rawValue.toFixed(1) + "% (+" + item.diff + ")",
      };
    });
  };

  DashboardStore.prototype._computeTopVideos = function (startDate, endDateExclusive, category, shortsVal, channelId, sortBy) {
    var targetChannelIdx = null;
    if (channelId) {
      if (!this.channelIndexById.has(channelId)) {
        return [];
      }
      targetChannelIdx = this.channelIndexById.get(channelId);
    }

    var sortIdx = 3;
    if (sortBy === "likes") sortIdx = 4;
    else if (sortBy === "comments") sortIdx = 5;

    var matched = [];
    for (var v = 0; v < this.videos.length; v++) {
      var video = this.videos[v];
      var pd = video[2];
      if (!pd || pd < startDate || pd >= endDateExclusive) continue;
      var cIdx = video[0];
      if (targetChannelIdx !== null && cIdx !== targetChannelIdx) continue;
      if (!this._matchesCategory(cIdx, category)) continue;
      if (!this._matchesShorts(video[6], shortsVal)) continue;
      matched.push(video);
    }

    matched.sort(function (a, b) {
      var diff = b[sortIdx] - a[sortIdx];
      if (diff !== 0) return diff;
      if (b[2] > a[2]) return 1;
      if (b[2] < a[2]) return -1;
      return 0;
    });

    var self = this;
    return matched.map(function (video) {
      var ch = self.channels[video[0]];
      return {
        channel_id: ch[0],
        channel_name: ch[1] || ch[0],
        video_id: video[1],
        title: video[7],
        publish_date: video[2],
        max_views: video[3] || 0,
        max_likes: video[4] || 0,
        max_comments: video[5] || 0,
      };
    });
  };

  DashboardStore.prototype._resolveRange = function (options) {
    var controls = this.controls;
    var sMonth = (options.start_month || controls.default_range_start).trim();
    var eMonth = (options.end_month || controls.default_range_end).trim();
    var normalized = normalizeMonthRange(sMonth, eMonth);
    var startRange = monthToDateRange(normalized[0]);
    var endRange = monthToDateRange(normalized[1]);
    return {
      startMonth: normalized[0],
      endMonth: normalized[1],
      startDate: startRange[0],
      endDateExclusive: endRange[1],
    };
  };

  DashboardStore.prototype.getOverview = function (options) {
    options = options || {};
    var category = normalizeCategory(options.category);
    var shortsVal = normalizeShorts(options.is_shorts);
    var range = this._resolveRange(options);
    var startDate = range.startDate;
    var endDateExclusive = range.endDateExclusive;

    var totalVideos = 0;
    var channelSet = new Set();
    var monthlyPublish = new Map();
    var monthlyViews = new Map();

    for (var v = 0; v < this.videos.length; v++) {
      var video = this.videos[v];
      var pd = video[2];
      if (!pd || pd < startDate || pd >= endDateExclusive) continue;
      var cIdx = video[0];
      if (!this._matchesCategory(cIdx, category)) continue;
      if (!this._matchesShorts(video[6], shortsVal)) continue;

      totalVideos += 1;
      channelSet.add(cIdx);
      var monthKey = pd.slice(0, 7);
      monthlyPublish.set(monthKey, (monthlyPublish.get(monthKey) || 0) + 1);
      monthlyViews.set(monthKey, (monthlyViews.get(monthKey) || 0) + (video[3] || 0));
    }

    var sortedMonths = Array.from(monthlyPublish.keys()).sort(compareTextAsc);
    var monthlyPublishTrend = sortedMonths.map(function (m) {
      return { label: m, value: monthlyPublish.get(m) };
    });
    var monthlyViewsTrend = sortedMonths.map(function (m) {
      return { label: m, value: monthlyViews.get(m) };
    });

    var activeMask = this._getActiveChannelsInRange(startDate, endDateExclusive, shortsVal);
    var allTopChannels = this._computeTopChannels(startDate, endDateExclusive, category, shortsVal);
    var allTopSubscribers = this._computeTopSubscribers(startDate, endDateExclusive, category, activeMask);
    var allGrowth = this._computeFastestGrowth(startDate, endDateExclusive, category, activeMask);
    var allTopVideos = this._computeTopVideos(startDate, endDateExclusive, category, shortsVal, null, "views");
    var allTopLikes = this._computeTopVideos(startDate, endDateExclusive, category, shortsVal, null, "likes");
    var allTopComments = this._computeTopVideos(startDate, endDateExclusive, category, shortsVal, null, "comments");

    var topChannels = allTopChannels.slice(0, 10);
    return {
      latest_data_date: this.latestDataDate,
      latest_statistics_date: this.latestStatisticsDate,
      latest_statistics_month: this.latestStatisticsDate ? this.latestStatisticsDate.slice(0, 7) : null,
      default_channel_id: topChannels.length > 0 ? topChannels[0].channel_id : null,
      stats: [
        { label: "區間影片總筆數", value: totalVideos },
        { label: "區間頻道數", value: channelSet.size },
      ],
      top_channels: topChannels,
      monthly_publish_trend: monthlyPublishTrend,
      monthly_views_trend: monthlyViewsTrend,
      top_subscribers: allTopSubscribers.slice(0, 10),
      fastest_subscriber_growth: allGrowth.slice(0, 10),
      top_videos: allTopVideos.slice(0, 12),
      top_likes: allTopLikes.slice(0, 12),
      top_comments: allTopComments.slice(0, 12),
      totals: {
        topChannels: allTopChannels.length,
        topSubscribers: allTopSubscribers.length,
        growth: allGrowth.length,
        topVideos: allTopVideos.length,
        topLikes: allTopLikes.length,
        topComments: allTopComments.length,
      },
    };
  };

  DashboardStore.prototype.getSectionDetails = function (options) {
    options = options || {};
    var section = String(options.section || "").trim();
    if (!section) {
      throw new Error("missing section");
    }

    var category = normalizeCategory(options.category);
    var shortsVal = normalizeShorts(options.is_shorts);
    var limit = options.limit !== undefined ? Number(options.limit) : 30;
    var offset = options.offset !== undefined ? Number(options.offset) : 0;
    var channelId = options.channel_id ? String(options.channel_id).trim() : null;
    var range = this._resolveRange(options);
    var startDate = range.startDate;
    var endDateExclusive = range.endDateExclusive;

    var allRows;
    if (section === "topChannels") {
      allRows = this._computeTopChannels(startDate, endDateExclusive, category, shortsVal);
    } else if (section === "topSubscribers") {
      var subMask = this._getActiveChannelsInRange(startDate, endDateExclusive, shortsVal);
      allRows = this._computeTopSubscribers(startDate, endDateExclusive, category, subMask);
    } else if (section === "growth") {
      var growthMask = this._getActiveChannelsInRange(startDate, endDateExclusive, shortsVal);
      allRows = this._computeFastestGrowth(startDate, endDateExclusive, category, growthMask);
    } else if (section === "topVideos" || section === "channelTopVideos") {
      allRows = this._computeTopVideos(startDate, endDateExclusive, category, shortsVal, channelId, "views");
    } else if (section === "topLikes") {
      allRows = this._computeTopVideos(startDate, endDateExclusive, category, shortsVal, channelId, "likes");
    } else if (section === "topComments") {
      allRows = this._computeTopVideos(startDate, endDateExclusive, category, shortsVal, channelId, "comments");
    } else {
      throw new Error("unknown section: " + section);
    }

    var sliced = allRows.slice(offset, offset + limit);
    return {
      section: section,
      rows: sliced,
      total: allRows.length,
      has_more: offset + sliced.length < allRows.length,
    };
  };

  DashboardStore.prototype.getChannelDetail = function (options) {
    options = options || {};
    var channelId = String(options.channel_id || "").trim();
    if (!channelId) {
      throw new Error("missing channel_id");
    }

    var category = normalizeCategory(options.category);
    var shortsVal = normalizeShorts(options.is_shorts);
    var range = this._resolveRange(options);
    var startDate = range.startDate;
    var endDateExclusive = range.endDateExclusive;

    if (!this.channelIndexById.has(channelId)) {
      return {
        channel_id: channelId,
        views_by_publish_month: [],
        publish_count_by_month: [],
        subscriber_trend_by_month: [],
        top_videos: [],
        total_videos: 0,
      };
    }

    var targetIdx = this.channelIndexById.get(channelId);
    var monthlyPublish = new Map();
    var monthlyViews = new Map();
    var matchedVideos = [];

    if (this._matchesCategory(targetIdx, category)) {
      for (var v = 0; v < this.videos.length; v++) {
        var video = this.videos[v];
        if (video[0] !== targetIdx) continue;
        var pd = video[2];
        if (!pd || pd < startDate || pd >= endDateExclusive) continue;
        if (!this._matchesShorts(video[6], shortsVal)) continue;

        var monthKey = pd.slice(0, 7);
        monthlyPublish.set(monthKey, (monthlyPublish.get(monthKey) || 0) + 1);
        monthlyViews.set(monthKey, (monthlyViews.get(monthKey) || 0) + (video[3] || 0));
        matchedVideos.push(video);
      }
    }

    var sortedMonths = Array.from(monthlyPublish.keys()).sort(compareTextAsc);
    var viewsByPublishMonth = sortedMonths.map(function (m) {
      return { label: m, value: monthlyViews.get(m) };
    });
    var publishCountByMonth = sortedMonths.map(function (m) {
      return { label: m, value: monthlyPublish.get(m) };
    });

    var subscriberTrend = [];
    if (this._matchesCategory(targetIdx, category)) {
      var latestByMonth = new Map();
      for (var s = 0; s < this.stats.length; s++) {
        var snap = this.stats[s];
        var d = snap[0];
        if (d < startDate || d >= endDateExclusive) continue;
        var entries = snap[1];
        for (var e = 0; e < entries.length; e++) {
          if (entries[e][0] === targetIdx) {
            latestByMonth.set(d.slice(0, 7), entries[e][1] || 0);
            break;
          }
        }
      }
      var subMonths = Array.from(latestByMonth.keys()).sort(compareTextAsc);
      for (var i = 0; i < subMonths.length; i++) {
        var mk = subMonths[i];
        var val = latestByMonth.get(mk);
        if (val > 0) {
          subscriberTrend.push({ label: mk, value: val });
        }
      }
    }

    matchedVideos.sort(function (a, b) {
      if (b[3] !== a[3]) return b[3] - a[3];
      if (b[2] > a[2]) return 1;
      if (b[2] < a[2]) return -1;
      return 0;
    });

    var topVideos = matchedVideos.slice(0, 10).map(function (video) {
      return {
        video_id: video[1],
        title: video[7],
        publish_date: video[2],
        max_likes: video[4] || 0,
        max_comments: video[5] || 0,
        max_views: video[3] || 0,
      };
    });

    return {
      channel_id: channelId,
      views_by_publish_month: viewsByPublishMonth,
      publish_count_by_month: publishCountByMonth,
      subscriber_trend_by_month: subscriberTrend,
      top_videos: topVideos,
      total_videos: matchedVideos.length,
    };
  };

  async function decompressGzip(bytes) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("您的瀏覽器版本過舊，不支援 gzip 解壓縮（請升級至較新版本的 Chrome、Safari、Edge 或 Firefox）。");
    }
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  }

  async function loadDataset(basePath) {
    var rootPath = (basePath || "data").replace(/\/+$/, "");
    var meta = {};

    try {
      var metaResp = await fetch(rootPath + "/meta.json", { cache: "no-store" });
      if (metaResp.ok) {
        meta = await metaResp.json();
      }
    } catch (e) {
      // meta.json 為輔助檔，失敗時仍可繼續讀取主資料檔
      meta = {};
    }

    var dataUrl = rootPath + "/dashboard.json.gz";
    if (meta && meta.version) {
      dataUrl += "?v=" + encodeURIComponent(meta.version);
    }

    var dataResp = await fetch(dataUrl);
    if (!dataResp.ok) {
      throw new Error("無法讀取資料檔 (" + dataResp.status + ")：" + dataUrl);
    }

    var buffer = await dataResp.arrayBuffer();
    var bytes = new Uint8Array(buffer);
    var jsonText;
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      jsonText = await decompressGzip(bytes);
    } else {
      jsonText = new TextDecoder("utf-8").decode(bytes);
    }

    var payload = JSON.parse(jsonText);
    return {
      store: new DashboardStore(payload),
      meta: meta,
    };
  }

  return {
    DashboardStore: DashboardStore,
    loadDataset: loadDataset,
    normalizeCategory: normalizeCategory,
    normalizeShorts: normalizeShorts,
    monthToDateRange: monthToDateRange,
    normalizeMonthRange: normalizeMonthRange,
  };
});
