extends RefCounted
## The luminance statistics that a saved shot reports.

## The grid of samples, per side.
const GRID := 64


## Mean and standard deviation of image's luminance (0-255) over up to GRID x GRID samples.
static func stats(image: Image) -> Dictionary:
	var values: Array[float] = []
	var step_x := maxi(1, floori(image.get_width() / float(GRID)))
	var step_y := maxi(1, floori(image.get_height() / float(GRID)))
	for y: int in range(0, image.get_height(), step_y):
		for x: int in range(0, image.get_width(), step_x):
			values.append(image.get_pixel(x, y).get_luminance() * 255.0)
	var mean := 0.0
	for value: float in values:
		mean += value
	mean /= maxf(1.0, values.size())
	var spread := 0.0
	for value: float in values:
		spread += (value - mean) * (value - mean)
	return {"mean": mean, "std": sqrt(spread / maxf(1.0, values.size()))}
