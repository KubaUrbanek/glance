package handler

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"glance/auth"
	"glance/config"
)

var (
	openMeteoBaseURL  = "https://api.open-meteo.com/v1/forecast"
	openMeteoAirURL   = "https://air-quality-api.open-meteo.com/v1/air-quality"
	weatherHTTPClient = &http.Client{Timeout: 12 * time.Second}

	weatherCacheMu sync.Mutex
	weatherCache   weatherCacheEntry
)

const weatherCacheTTL = 5 * time.Minute

type weatherCacheEntry struct {
	key       string
	weather   []CityWeather
	fetchedAt time.Time
}

type HourlyForecast struct {
	Time        string  `json:"time"`
	TempC       float64 `json:"tempC"`
	WeatherCode int     `json:"weatherCode"`
	PrecipProb  int     `json:"precipProb"`
	IsDay       bool    `json:"isDay"`
}

type DailyForecast struct {
	Date          string  `json:"date"`
	WeatherCode   int     `json:"weatherCode"`
	HighC         float64 `json:"highC"`
	LowC          float64 `json:"lowC"`
	PrecipProbMax int     `json:"precipProbMax"`
	PrecipSumMm   float64 `json:"precipSumMm,omitempty"`
	UVIndexMax    float64 `json:"uvIndexMax"`
}

// RainPeriod is an approximate local forecast window (not a measured event).
type RainPeriod struct {
	Kind   string `json:"kind"`
	Start  string `json:"start"`
	End    string `json:"end,omitempty"`
	Likely bool   `json:"likely,omitempty"`
}

type CityWeather struct {
	CityID              string           `json:"cityId"`
	UTCOffsetSeconds    int              `json:"utcOffsetSeconds"`
	TempC               float64          `json:"tempC"`
	FeelsLikeC          float64          `json:"feelsLikeC"`
	DewPointC           float64          `json:"dewPointC"`
	Humidity            int              `json:"humidity"`
	WindKmh             float64          `json:"windKmh"`
	PressureHpa         *float64         `json:"pressureHpa,omitempty"`
	WindGustKmh         *float64         `json:"windGustKmh,omitempty"`
	WindDirection       *float64         `json:"windDirection,omitempty"`
	VisibilityM         float64          `json:"visibilityM"`
	WeatherCode         int              `json:"weatherCode"`
	IsDay               bool             `json:"isDay"`
	CloudCover          int              `json:"cloudCover"`
	HighC               float64          `json:"highC"`
	LowC                float64          `json:"lowC"`
	Sunrise             string           `json:"sunrise"`
	Sunset              string           `json:"sunset"`
	PrecipSumMm         float64          `json:"precipSumMm"`
	SunshineSeconds     float64          `json:"sunshineSeconds"`
	TempDeltaYesterdayC *float64         `json:"tempDeltaYesterdayC"`
	RainNowcast         string           `json:"rainNowcast,omitempty"`
	RainPeriods         []RainPeriod     `json:"rainPeriods,omitempty"`
	USAqi               *int             `json:"usAqi"`
	PM25                *float64         `json:"pm25"`
	PM10                *float64         `json:"pm10"`
	PM25Average24h      *float64         `json:"pm25Average24h"`
	PM10Average24h      *float64         `json:"pm10Average24h"`
	UVIndex             *float64         `json:"uvIndex"`
	Hourly              []HourlyForecast `json:"hourly"`
	Daily               []DailyForecast  `json:"daily"`
}

type WeatherResponse struct {
	Version   string                 `json:"version"`
	FetchedAt string                 `json:"fetchedAt"`
	Config    config.DashboardConfig `json:"config"`
	Weather   []CityWeather          `json:"weather"`
}

// Open-Meteo Forecast raw response structures.
type omLocation struct {
	UTCOffsetSeconds int          `json:"utc_offset_seconds"`
	Current          omCurrent    `json:"current"`
	Minutely15       omMinutely15 `json:"minutely_15"`
	Hourly           omHourly     `json:"hourly"`
	Daily            omDaily      `json:"daily"`
}

type omCurrent struct {
	Time                string   `json:"time"`
	Temperature2m       float64  `json:"temperature_2m"`
	ApparentTemperature float64  `json:"apparent_temperature"`
	DewPoint2m          float64  `json:"dew_point_2m"`
	RelativeHumidity2m  int      `json:"relative_humidity_2m"`
	WeatherCode         int      `json:"weather_code"`
	WindSpeed10m        float64  `json:"wind_speed_10m"`
	PressureMSL         *float64 `json:"pressure_msl"`
	WindGusts10m        *float64 `json:"wind_gusts_10m"`
	WindDirection10m    *float64 `json:"wind_direction_10m"`
	Visibility          float64  `json:"visibility"`
	IsDay               int      `json:"is_day"`
	CloudCover          int      `json:"cloud_cover"`
}

type omMinutely15 struct {
	Time          []string  `json:"time"`
	Precipitation []float64 `json:"precipitation"`
}

type omHourly struct {
	Time                     []string  `json:"time"`
	Temperature2m            []float64 `json:"temperature_2m"`
	WeatherCode              []int     `json:"weather_code"`
	PrecipitationProbability []int     `json:"precipitation_probability"`
	IsDay                    []int     `json:"is_day"`
}

type omDaily struct {
	Time                        []string  `json:"time"`
	WeatherCode                 []int     `json:"weather_code"`
	Temperature2mMax            []float64 `json:"temperature_2m_max"`
	Temperature2mMin            []float64 `json:"temperature_2m_min"`
	PrecipitationProbabilityMax []int     `json:"precipitation_probability_max"`
	PrecipitationSum            []float64 `json:"precipitation_sum"`
	SunshineDuration            []float64 `json:"sunshine_duration"`
	UVIndexMax                  []float64 `json:"uv_index_max"`
	Sunrise                     []string  `json:"sunrise"`
	Sunset                      []string  `json:"sunset"`
}

// Open-Meteo Air Quality raw response structures.
type omAirLocation struct {
	Current omAirCurrent `json:"current"`
	Hourly  struct {
		Time []string   `json:"time"`
		PM25 []*float64 `json:"pm2_5"`
		PM10 []*float64 `json:"pm10"`
	} `json:"hourly"`
}

type omAirCurrent struct {
	Time    string   `json:"time"`
	PM10    *float64 `json:"pm10"`
	USAqi   *int     `json:"us_aqi"`
	PM25    *float64 `json:"pm2_5"`
	UVIndex *float64 `json:"uv_index"`
}

// WeatherHandler serves GET /api/weather on Vercel (and locally via cmd/devserver).
func WeatherHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		auth.WriteJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !auth.RequireAuth(w, r) {
		return
	}

	cfg, version, isDevDisk, err := config.LoadNormalizedConfig()
	if err != nil {
		auth.WriteJSONError(w, http.StatusInternalServerError, fmt.Sprintf("invalid dashboard config: %v", err))
		return
	}

	forceRefresh := r.URL.Query().Get("refresh") == "1"
	cities := append([]config.CityConfig(nil), cfg.Cities...)
	if len(cities) > 0 && cities[0].ID == "opole" {
		var point [2]float64
		if raw := os.Getenv("GLANCE_OPOLE_POINT"); raw != "" {
			if err := json.Unmarshal([]byte(raw), &point); err != nil ||
				point[0] < 50.6 || point[0] > 50.8 || point[1] < 17.8 || point[1] > 18.1 {
				auth.WriteJSONError(w, http.StatusInternalServerError, "Nieprawidłowa lokalizacja prognozy")
				return
			}
			cities[0].Lat, cities[0].Lon = point[0], point[1]
		}
	}
	weather, err := fetchAllWeatherCached(cities, forceRefresh)
	if err != nil {
		auth.WriteJSONError(w, http.StatusBadGateway, fmt.Sprintf("failed to fetch weather: %v", err))
		return
	}

	resp := WeatherResponse{
		Version:   version,
		FetchedAt: time.Now().UTC().Format(time.RFC3339),
		Config:    cfg,
		Weather:   weather,
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if isDevDisk || auth.IsRequired() {
		w.Header().Set("Cache-Control", "private, no-store")
	} else {
		w.Header().Set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=300")
	}
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return
	}
	_ = json.NewEncoder(w).Encode(resp)
}

func weatherCacheKey(cities []config.CityConfig) string {
	parts := make([]string, len(cities))
	for i, c := range cities {
		parts[i] = fmt.Sprintf("%s:%.4f,%.4f", c.ID, c.Lat, c.Lon)
	}
	return strings.Join(parts, "|")
}

func fetchAllWeatherCached(cities []config.CityConfig, forceRefresh bool) ([]CityWeather, error) {
	key := weatherCacheKey(cities)
	if !forceRefresh {
		weatherCacheMu.Lock()
		if weatherCache.key == key && len(weatherCache.weather) == len(cities) && time.Since(weatherCache.fetchedAt) < weatherCacheTTL {
			out := make([]CityWeather, len(weatherCache.weather))
			copy(out, weatherCache.weather)
			weatherCacheMu.Unlock()
			return out, nil
		}
		weatherCacheMu.Unlock()
	}

	fresh, err := fetchAllWeather(cities)
	if err == nil {
		weatherCacheMu.Lock()
		cachedCopy := make([]CityWeather, len(fresh))
		copy(cachedCopy, fresh)
		weatherCache = weatherCacheEntry{
			key:       key,
			weather:   cachedCopy,
			fetchedAt: time.Now(),
		}
		weatherCacheMu.Unlock()
		return fresh, nil
	}

	weatherCacheMu.Lock()
	if weatherCache.key == key && len(weatherCache.weather) == len(cities) {
		stale := make([]CityWeather, len(weatherCache.weather))
		copy(stale, weatherCache.weather)
		weatherCacheMu.Unlock()
		log.Printf("[weather] serving stale cache after upstream error: %v", err)
		return stale, nil
	}
	weatherCacheMu.Unlock()
	return nil, err
}

func fetchAllWeather(cities []config.CityConfig) ([]CityWeather, error) {
	lats := make([]string, len(cities))
	lons := make([]string, len(cities))
	for i, c := range cities {
		lats[i] = strconv.FormatFloat(c.Lat, 'f', 4, 64)
		lons[i] = strconv.FormatFloat(c.Lon, 'f', 4, 64)
	}
	latCSV := strings.Join(lats, ",")
	lonCSV := strings.Join(lons, ",")

	var (
		locations  []omLocation
		airList    []omAirLocation
		weatherErr error
		wg         sync.WaitGroup
	)

	wg.Add(2)

	// 1. Forecast + yesterday comparison (past_days=1) + 15-min rain nowcast + 5-day daily
	go func() {
		defer wg.Done()
		params := url.Values{}
		params.Set("latitude", latCSV)
		params.Set("longitude", lonCSV)
		params.Set("timezone", "auto")
		params.Set("current", "temperature_2m,apparent_temperature,dew_point_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,pressure_msl,visibility,is_day,cloud_cover")
		params.Set("minutely_15", "precipitation")
		params.Set("hourly", "temperature_2m,weather_code,precipitation_probability,is_day")
		params.Set("daily", "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunshine_duration,uv_index_max,sunrise,sunset")
		params.Set("past_days", "1")
		params.Set("forecast_days", "5")
		params.Set("temperature_unit", "celsius")
		params.Set("wind_speed_unit", "kmh")

		body, err := weatherHTTPGet(openMeteoBaseURL + "?" + params.Encode())
		if err != nil {
			log.Printf("[weather/forecast] open-meteo fetch failed: %v", err)
			weatherErr = err
			return
		}
		locations, weatherErr = decodeOpenMeteoSlice[omLocation](body)
		if weatherErr != nil {
			log.Printf("[weather/forecast] open-meteo decode failed: %v", weatherErr)
		}
	}()

	// 2. Air Quality + PM2.5 + live UV (best-effort; degrades gracefully if unavailable)
	go func() {
		defer wg.Done()
		params := url.Values{}
		params.Set("latitude", latCSV)
		params.Set("longitude", lonCSV)
		params.Set("timezone", "GMT")
		params.Set("current", "us_aqi,pm2_5,pm10,uv_index")
		params.Set("hourly", "pm2_5,pm10")
		params.Set("past_hours", "24")
		params.Set("forecast_hours", "1")

		body, err := weatherHTTPGet(openMeteoAirURL + "?" + params.Encode())
		if err != nil {
			log.Printf("[weather/air] open-meteo air quality fetch failed: %v", err)
			return
		}
		decoded, err := decodeOpenMeteoSlice[omAirLocation](body)
		if err != nil {
			log.Printf("[weather/air] open-meteo air quality decode failed: %v", err)
			return
		}
		airList = decoded
	}()

	wg.Wait()

	if weatherErr != nil {
		return nil, weatherErr
	}
	if len(locations) != len(cities) {
		return nil, fmt.Errorf("expected %d weather entries, got %d", len(cities), len(locations))
	}

	result := make([]CityWeather, len(cities))
	for i, loc := range locations {
		var air *omAirLocation
		if i < len(airList) {
			air = &airList[i]
		}
		result[i] = mapLocationWeather(cities[i].ID, loc, air)
	}
	return result, nil
}

func weatherHTTPGet(reqURL string) ([]byte, error) {
	resp, err := weatherHTTPClient.Get(reqURL)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("upstream returned status %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
}

// decodeOpenMeteoSlice handles both single-location JSON objects and
// multi-location JSON arrays returned by Open-Meteo.
func decodeOpenMeteoSlice[T any](body []byte) ([]T, error) {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return nil, fmt.Errorf("empty response body")
	}
	if trimmed[0] == '[' {
		var list []T
		if err := json.Unmarshal(trimmed, &list); err != nil {
			return nil, err
		}
		return list, nil
	}
	var single T
	if err := json.Unmarshal(trimmed, &single); err != nil {
		return nil, err
	}
	return []T{single}, nil
}

func pmAverage24h(values []*float64, end int) *float64 {
	if end < 24 || end > len(values) {
		return nil
	}
	var sum float64
	for _, value := range values[end-24 : end] {
		if value == nil {
			return nil
		}
		sum += *value
	}
	average := sum / 24
	return &average
}

func mapLocationWeather(cityID string, loc omLocation, air *omAirLocation) CityWeather {
	todayIdx := findTodayDailyIndex(loc.Current.Time, loc.Daily.Time)

	var highC, lowC, precipSumMm, sunshineSeconds float64
	if todayIdx < len(loc.Daily.Temperature2mMax) {
		highC = loc.Daily.Temperature2mMax[todayIdx]
	}
	if todayIdx < len(loc.Daily.Temperature2mMin) {
		lowC = loc.Daily.Temperature2mMin[todayIdx]
	}
	if todayIdx < len(loc.Daily.PrecipitationSum) {
		precipSumMm = loc.Daily.PrecipitationSum[todayIdx]
	}
	if todayIdx < len(loc.Daily.SunshineDuration) {
		sunshineSeconds = loc.Daily.SunshineDuration[todayIdx]
	}

	sunrise := "06:30"
	if todayIdx < len(loc.Daily.Sunrise) {
		sunrise = extractClockHHMM(loc.Daily.Sunrise[todayIdx], sunrise)
	}
	sunset := "18:30"
	if todayIdx < len(loc.Daily.Sunset) {
		sunset = extractClockHHMM(loc.Daily.Sunset[todayIdx], sunset)
	}

	var usAqi *int
	var pm25, pm10, pm25Average, pm10Average *float64
	var uvIndex *float64
	if air != nil {
		usAqi = air.Current.USAqi
		pm25, pm10 = air.Current.PM25, air.Current.PM10
		for i, timestamp := range air.Hourly.Time {
			if timestamp == air.Current.Time {
				pm25Average = pmAverage24h(air.Hourly.PM25, i)
				pm10Average = pmAverage24h(air.Hourly.PM10, i)
				break
			}
		}
		uvIndex = air.Current.UVIndex
	}

	periods := computeRainPeriods(loc.Current.Time, loc.Minutely15, loc.Hourly)
	return CityWeather{
		CityID:              cityID,
		UTCOffsetSeconds:    loc.UTCOffsetSeconds,
		TempC:               loc.Current.Temperature2m,
		FeelsLikeC:          loc.Current.ApparentTemperature,
		DewPointC:           loc.Current.DewPoint2m,
		Humidity:            loc.Current.RelativeHumidity2m,
		WindKmh:             loc.Current.WindSpeed10m,
		VisibilityM:         loc.Current.Visibility,
		PressureHpa:         loc.Current.PressureMSL,
		WindGustKmh:         loc.Current.WindGusts10m,
		WindDirection:       loc.Current.WindDirection10m,
		WeatherCode:         loc.Current.WeatherCode,
		IsDay:               loc.Current.IsDay == 1,
		CloudCover:          loc.Current.CloudCover,
		HighC:               highC,
		LowC:                lowC,
		Sunrise:             sunrise,
		Sunset:              sunset,
		PrecipSumMm:         precipSumMm,
		SunshineSeconds:     sunshineSeconds,
		TempDeltaYesterdayC: computeTempDeltaYesterday(loc.Current.Time, loc.Current.Temperature2m, loc.Hourly, loc.Daily, todayIdx),
		RainNowcast:         formatRainNowcast(periods),
		RainPeriods:         periods,
		USAqi:               usAqi,
		PM25:                pm25,
		PM10:                pm10,
		PM25Average24h:      pm25Average,
		PM10Average24h:      pm10Average,
		UVIndex:             uvIndex,
		Hourly:              extractNextHours(loc.Current.Time, loc.Hourly, 24),
		Daily:               extractDailyForecast(loc.Daily, todayIdx, 5),
	}
}

func findTodayDailyIndex(currentISO string, dailyTimes []string) int {
	if len(dailyTimes) == 0 {
		return 0
	}
	if len(currentISO) >= 10 {
		todayDate := currentISO[:10]
		for i, d := range dailyTimes {
			if d == todayDate {
				return i
			}
		}
	}
	if len(dailyTimes) > 5 {
		return 1
	}
	return 0
}

func computeTempDeltaYesterday(
	currentISO string,
	currentTempC float64,
	hourly omHourly,
	daily omDaily,
	todayIdx int,
) *float64 {
	if len(currentISO) >= 13 && len(hourly.Time) >= 25 && len(hourly.Temperature2m) == len(hourly.Time) {
		currentHourPrefix := currentISO[:13] + ":00"
		for i, t := range hourly.Time {
			if t == currentHourPrefix && i >= 24 {
				delta := currentTempC - hourly.Temperature2m[i-24]
				return &delta
			}
		}
	}
	if todayIdx >= 1 && todayIdx < len(daily.Temperature2mMax) {
		delta := daily.Temperature2mMax[todayIdx] - daily.Temperature2mMax[todayIdx-1]
		return &delta
	}
	return nil
}

const likelyPrecipitationProbability = 60

// The probability for an hourly timestamp describes precipitation in the preceding hour.
// The 15-minute forecast uses the same convention, so match its ending time
// to the enclosing hourly interval (round up, retaining exact hour boundaries).
func rainProbabilityAt(precipTime string, hourly omHourly) (int, bool) {
	t, err := time.Parse("2006-01-02T15:04", precipTime)
	if err != nil {
		return 0, false
	}
	hourEnd := t.Truncate(time.Hour)
	if t.After(hourEnd) {
		hourEnd = hourEnd.Add(time.Hour)
	}
	for i, timestamp := range hourly.Time {
		if timestamp == hourEnd.Format("2006-01-02T15:04") && i < len(hourly.PrecipitationProbability) {
			prob := hourly.PrecipitationProbability[i]
			return prob, prob >= 0 && prob <= 100
		}
	}
	return 0, false
}

// Show one upcoming transition and, when supported by the model, its duration
// and the immediately following rain period. A dry quarter alone is not an end.
func computeRainPeriods(currentISO string, m15 omMinutely15, hourly omHourly) []RainPeriod {
	const (
		layout            = "2006-01-02T15:04"
		quarter           = 15 * time.Minute
		rainThresholdMm   = 0.05
		transitionHorizon = 2 * time.Hour
		detailHorizon     = 6 * time.Hour
	)
	if len(currentISO) < 16 || len(m15.Time) == 0 || len(m15.Precipitation) < len(m15.Time) {
		return nil
	}
	now, err := time.Parse(layout, currentISO[:16])
	if err != nil {
		return nil
	}
	// The current model timestamp is a quarter-hour boundary. Precipitation
	// at T is the total in (T-15 min, T]; a future interval begins at T-15.
	startIdx := -1
	for i, stamp := range m15.Time {
		if stamp > currentISO[:16] {
			break
		}
		startIdx = i
	}
	if startIdx < 0 {
		return nil
	}
	base, err := time.Parse(layout, m15.Time[startIdx])
	if err != nil || now.Sub(base) >= quarter {
		return nil
	}
	// Only contiguous, valid quarter-hours count. An incomplete forecast
	// must not be interpreted as a dry period or a known ending time.
	end := startIdx + 1
	for end < len(m15.Time) && end-startIdx <= int(detailHorizon/quarter) {
		t, err := time.Parse(layout, m15.Time[end])
		if err != nil || !t.Equal(base.Add(time.Duration(end-startIdx)*quarter)) || m15.Precipitation[end] < 0 {
			break
		}
		end++
	}
	if m15.Precipitation[startIdx] < 0 {
		return nil
	}
	wet := func(i int) bool { return m15.Precipitation[i] >= rainThresholdMm }
	transition := func(from int, toWet bool) int {
		for i := from; i < end; i++ {
			if wet(i) == toWet {
				return i
			}
		}
		return -1
	}
	boundary := func(i int) time.Time { return base.Add(time.Duration(i-startIdx-1) * quarter) }
	clock := func(i int) string { return boundary(i).Format("15:04") }
	rainPeriod := func(i int) RainPeriod {
		prob, ok := rainProbabilityAt(m15.Time[i], hourly)
		period := RainPeriod{Kind: "rain", Start: clock(i), Likely: ok && prob >= likelyPrecipitationProbability}
		if stop := transition(i+1, false); stop >= 0 {
			period.End = clock(stop)
		}
		return period
	}
	rainsNow := wet(startIdx)
	first := transition(startIdx+1, !rainsNow)
	if first < 0 || boundary(first).Sub(now) > transitionHorizon {
		return nil
	}
	if !rainsNow {
		return []RainPeriod{rainPeriod(first)}
	}
	// Rain is ongoing: a dry interval with a later wet interval is a break.
	if restart := transition(first+1, true); restart >= 0 {
		return []RainPeriod{{Kind: "break", Start: clock(first), End: clock(restart)}, rainPeriod(restart)}
	}
	// Report a possible ending only with at least an hour of continuous dry
	// forecast and no high ensemble probability over the next two hours.
	// Otherwise describe it as a possible break, without inventing a return.
	stableDry := end-first >= 4
	for i := first; i < end && i < first+8; i++ {
		if prob, ok := rainProbabilityAt(m15.Time[i], hourly); ok && prob >= likelyPrecipitationProbability {
			stableDry = false
			break
		}
	}
	if stableDry {
		return []RainPeriod{{Kind: "end", Start: clock(first)}}
	}
	return []RainPeriod{{Kind: "break", Start: clock(first)}}
}

// Keep the text field for older clients while rendering typed periods in Glance.
func computeRainNowcast(currentISO string, m15 omMinutely15, hourly omHourly) string {
	return formatRainNowcast(computeRainPeriods(currentISO, m15, hourly))
}

func formatRainNowcast(periods []RainPeriod) string {
	if len(periods) == 0 {
		return ""
	}
	first := periods[0]
	if first.Kind == "end" {
		return "Możliwy koniec deszczu ok. " + first.Start
	}
	label := func(period RainPeriod) string {
		if period.Kind == "break" {
			return "Możliwa przerwa"
		}
		if period.Likely {
			return "Prawdopodobny deszcz"
		}
		return "Możliwy deszcz"
	}
	message := label(first) + " od ok. " + first.Start
	if first.End != "" {
		message = label(first) + " ok. " + first.Start + "–" + first.End
	}
	if len(periods) > 1 {
		second := periods[1]
		message += " · potem " + strings.ToLower(label(second))
		if second.End != "" {
			message += " do ok. " + second.End
		}
	}
	return message
}

func extractClockHHMM(iso string, fallback string) string {
	idx := strings.IndexByte(iso, 'T')
	if idx == -1 || idx+6 > len(iso) {
		return fallback
	}
	return iso[idx+1 : idx+6]
}

func extractDailyForecast(daily omDaily, startIdx int, limit int) []DailyForecast {
	n := len(daily.Time)
	if n == 0 || limit <= 0 || startIdx >= n {
		return []DailyForecast{}
	}
	end := startIdx + limit
	if end > n {
		end = n
	}
	out := make([]DailyForecast, 0, end-startIdx)
	for i := startIdx; i < end; i++ {
		var code int
		if i < len(daily.WeatherCode) {
			code = daily.WeatherCode[i]
		}
		var highC, lowC float64
		if i < len(daily.Temperature2mMax) {
			highC = daily.Temperature2mMax[i]
		}
		if i < len(daily.Temperature2mMin) {
			lowC = daily.Temperature2mMin[i]
		}
		var precip int
		if i < len(daily.PrecipitationProbabilityMax) {
			precip = daily.PrecipitationProbabilityMax[i]
		}
		var precipSum float64
		if i < len(daily.PrecipitationSum) {
			precipSum = daily.PrecipitationSum[i]
		}
		var uv float64
		if i < len(daily.UVIndexMax) {
			uv = daily.UVIndexMax[i]
		}
		out = append(out, DailyForecast{
			Date:          daily.Time[i],
			WeatherCode:   code,
			HighC:         highC,
			LowC:          lowC,
			PrecipProbMax: precip,
			PrecipSumMm:   precipSum,
			UVIndexMax:    uv,
		})
	}
	return out
}

func extractNextHours(currentISO string, hourly omHourly, limit int) []HourlyForecast {
	n := len(hourly.Time)
	if n == 0 || limit <= 0 {
		return []HourlyForecast{}
	}

	startIdx := 0
	if len(currentISO) >= 13 {
		currentHourPrefix := currentISO[:13] + ":00"
		for i, t := range hourly.Time {
			if t > currentHourPrefix {
				startIdx = i
				break
			}
		}
	}

	out := make([]HourlyForecast, 0, limit)
	for i := startIdx; i < n && len(out) < limit; i++ {
		var tempC float64
		if i < len(hourly.Temperature2m) {
			tempC = hourly.Temperature2m[i]
		}
		var code int
		if i < len(hourly.WeatherCode) {
			code = hourly.WeatherCode[i]
		}
		var precip int
		if i < len(hourly.PrecipitationProbability) {
			precip = hourly.PrecipitationProbability[i]
		}
		isDay := true
		if i < len(hourly.IsDay) {
			isDay = hourly.IsDay[i] == 1
		}

		out = append(out, HourlyForecast{
			Time:        hourly.Time[i],
			TempC:       tempC,
			WeatherCode: code,
			PrecipProb:  precip,
			IsDay:       isDay,
		})
	}
	return out
}
