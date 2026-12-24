extends Node
var sum := 0.0
func _process(_d: float) -> void:
	for i in 900: sum += sqrt(i * 2.0)
