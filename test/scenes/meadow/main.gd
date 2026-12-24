# A small Godot test scene with mistakes planted on purpose.
extends Node3D
const Thinker := preload("res://thinker.gd")
var lost := []
func mesh(m: Mesh, at: Vector3, n: String, colour: Color, mat: StandardMaterial3D = null) -> MeshInstance3D:
	var i := MeshInstance3D.new()
	i.mesh = m
	i.position = at
	i.name = n
	if mat == null:
		mat = StandardMaterial3D.new()
		mat.albedo_color = colour
	i.material_override = mat
	add_child(i)
	return i
func _ready() -> void:
	var cam := Camera3D.new()
	cam.position = Vector3(0, 5, 24)
	cam.rotation_degrees.x = -8
	add_child(cam)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-50, 30, 0)
	sun.shadow_enabled = true
	add_child(sun)
	var ground := PlaneMesh.new()
	ground.size = Vector2(120, 120)
	mesh(ground, Vector3.ZERO, "Ground", Color("5d7f3c"))
	var cone := CylinderMesh.new()
	cone.top_radius = 0.0
	cone.bottom_radius = 1.0
	cone.height = 3.0
	cone.radial_segments = 8
	cone.rings = 1
	var leaf := StandardMaterial3D.new()
	leaf.albedo_color = Color("2f6b2a")
	for i in 600: mesh(cone, Vector3(randf() * 60 - 30, 1.5, randf() * -40 + 8), "Tree%d" % i, Color.GREEN, leaf)
	var fine := SphereMesh.new()
	fine.radial_segments = 300
	fine.rings = 150
	var solid := ArrayMesh.new()
	solid.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, fine.get_mesh_arrays())
	mesh(solid, Vector3(-3, 1, 14), "Statue", Color("b08d57"))
	for i in 60:
		var t := Node.new()
		t.name = "Thinker%d" % i
		t.set_script(Thinker)
		add_child(t)
func _process(_d: float) -> void:
	lost.append(Node.new())
