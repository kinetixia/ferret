# ferret in a Godot 4 game. Runs the project's main scene, measures it and tries cures while it runs.
# Started from outside with --script, so nothing is added to the project.
extends SceneTree

var job := {}
var out := {"frames": [], "trials": [], "failed": [], "pictures": []}
var last := 0
var pairs := 5
var base := 0.0
var noise := {"small": 0.0, "mean": 0.0}

func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	job = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	seed(20011)
	var scene: String = job.get("scene", "")
	if scene == "": scene = ProjectSettings.get_setting("application/run/main_scene", "")
	if scene == "" or change_scene_to_file(scene) != OK:
		out["error"] = "The project has no main scene that can be opened"
		finish()
		return
	work()

func finish() -> void:
	var f := FileAccess.open(job["out"], FileAccess.WRITE)
	f.store_string(JSON.stringify(out))
	f.close()
	quit()

func work() -> void:
	for i in 20: await process_frame
	out["engine"] = Engine.get_version_info()["string"]
	out["card"] = RenderingServer.get_video_adapter_name()
	out["renderer"] = RenderingServer.get_current_rendering_method()
	var size := root.get_texture().get_size()
	out["w"] = size.x
	out["h"] = size.y
	var total := int(job["seconds"] * 60)
	var stops := []
	for p in job["stops"]: stops.append(int(total * p))
	out["start"] = marks()
	last = Time.get_ticks_usec()
	for i in total:
		act(i)
		await process_frame
		var now := Time.get_ticks_usec()
		out["frames"].append([(now - last) / 1000.0, Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0, Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS) * 1000.0, Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME), Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)])
		if i == total / 2: out["middle"] = marks()
		if i + 1 in stops:
			await RenderingServer.frame_post_draw
			var file: String = job["dir"].path_join("%s-%d.png" % [job["name"], out["pictures"].size() + 1])
			root.get_texture().get_image().save_png(file)
			out["pictures"].append(file)
		last = Time.get_ticks_usec()
	out["end"] = marks()
	if job["try"]: await tries()
	finish()

func marks() -> Dictionary:
	return {"nodes": Performance.get_monitor(Performance.OBJECT_NODE_COUNT), "orphans": Performance.get_monitor(Performance.OBJECT_ORPHAN_NODE_COUNT), "objects": Performance.get_monitor(Performance.OBJECT_COUNT), "memory": Performance.get_monitor(Performance.MEMORY_STATIC), "graphics": Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED), "textures": Performance.get_monitor(Performance.RENDER_TEXTURE_MEM_USED)}

# ---- what the player does

func act(frame: int) -> void:
	for s in job["steps"]:
		if int(round(s["at"] * 60)) != frame: continue
		for k in ["down", "up", "press"]:
			if s.has(k):
				if k != "up": key(s[k], true)
				if k != "down": key(s[k], false)
		if s.has("action"): Input.action_press(s["action"])
		if s.has("release"): Input.action_release(s["release"])
		if s.has("look"):
			var m := InputEventMouseMotion.new()
			m.relative = Vector2(s["look"][0], s["look"][1])
			m.position = root.get_visible_rect().size / 2
			Input.parse_input_event(m)
		if s.has("click"):
			for on in [true, false]:
				var b := InputEventMouseButton.new()
				b.button_index = MOUSE_BUTTON_LEFT
				b.pressed = on
				b.position = Vector2(s["click"][0], s["click"][1])
				b.global_position = b.position
				Input.parse_input_event(b)

func key(code: String, on: bool) -> void:
	var e := InputEventKey.new()
	var n := code.trim_prefix("Key").trim_prefix("Digit").trim_prefix("Arrow").replace("ShiftLeft", "Shift").replace("ControlLeft", "Ctrl")
	e.keycode = OS.find_keycode_from_string(n)
	e.physical_keycode = e.keycode
	e.pressed = on
	Input.parse_input_event(e)

# ---- trials: the game stands still, a part is changed, the same picture is drawn again

func frames(n: int) -> float:
	var t := []
	for i in n:
		var a := Time.get_ticks_usec()
		await process_frame
		t.append((Time.get_ticks_usec() - a) / 1000.0)
	return middle(t)

func middle(t: Array) -> float:
	if t.is_empty(): return 0.0
	var s := t.duplicate()
	s.sort()
	return s[s.size() / 2] if s.size() % 2 else (s[s.size() / 2 - 1] + s[s.size() / 2]) / 2.0

func picture() -> Image:
	await RenderingServer.frame_post_draw
	var i := root.get_texture().get_image()
	i.convert(Image.FORMAT_RGB8)
	return i

# Largest difference of a patch of about 30 pixels, and the mean difference of the whole picture.
func difference(a: Image, b: Image) -> Dictionary:
	if a.get_size() != b.get_size(): return {"small": 255.0, "mean": 255.0}
	var x: Image = a.duplicate()
	var y: Image = b.duplicate()
	while x.get_width() > 48:
		x.resize(x.get_width() / 2, x.get_height() / 2, Image.INTERPOLATE_BILINEAR)
		y.resize(y.get_width() / 2, y.get_height() / 2, Image.INTERPOLATE_BILINEAR)
	return {"small": x.compute_image_metrics(y, false)["max"], "mean": a.compute_image_metrics(b, false)["mean"]}

func attempt(t: Dictionary) -> void:
	var gains := []
	var pic: Image = null
	await frames(2)
	var before := await frames(4)
	for i in pairs:
		t["begin"].call()
		await frames(3)
		var x := await frames(4)
		if i == 0 and t["kind"] == "cure": pic = await picture()
		t["end"].call()
		await frames(3)
		var after := await frames(4)
		gains.append((before + after) / 2.0 - x)
		before = after
	var gain := middle(gains)
	var off := []
	for g in gains: off.append(absf(g - gain))
	var error := 2.5 * 1.4826 * middle(off) / sqrt(gains.size())
	var r := {"id": t["id"], "kind": t["kind"], "title": t["title"], "what": t.get("what", []), "gain": gain, "error": error, "share": gain / base, "sure": absf(gain) > error and absf(gain) > base * 0.02}
	if pic:
		var d := difference(await picture(), pic)
		r["same"] = d["small"] <= maxf(6.0, noise["small"] * 1.3 + 2.0) and d["mean"] <= noise["mean"] + 0.4
		r["difference"] = d
	out["trials"].append(r)

func all(kind: String) -> Array:
	return root.find_children("*", kind, true, false)

func cost(id: String, title: String, begin: Callable, end: Callable, what := []) -> void:
	await attempt({"id": id, "kind": "cost", "title": title, "begin": begin, "end": end, "what": what})

func hide_all(id: String, title: String, nodes: Array, what := []) -> void:
	var seen := nodes.filter(func(n): return n.visible)
	if seen.is_empty(): return
	await cost(id, title, func(): seen.map(func(n): n.visible = false), func(): seen.map(func(n): n.visible = true), what)

func triangles(m: Mesh) -> int:
	var n := 0
	for i in m.get_surface_count():
		var a := m.surface_get_arrays(i)
		n += (a[Mesh.ARRAY_INDEX].size() if a[Mesh.ARRAY_INDEX] else a[Mesh.ARRAY_VERTEX].size()) / 3
	return n

func tries() -> void:
	var was := paused
	paused = true
	await frames(5)
	base = await frames(12)
	pairs = 3 if base > 80 else 5 if base > 25 else 9
	var a := await picture()
	for i in 3:
		await frames(1)
		var d := difference(a, await picture())
		noise = {"small": maxf(noise["small"], d["small"]), "mean": maxf(noise["mean"], d["mean"])}
	out["base"] = base
	out["noise"] = noise

	# Meshes that repeat, and heavy ones
	var groups := {}
	for n in all("MeshInstance3D"):
		if not n.is_visible_in_tree() or n.mesh == null or n.skin != null: continue
		var look := [n.mesh.get_rid().get_id(), n.material_override, n.material_overlay, n.cast_shadow, n.layers, n.transparency]
		for i in n.get_surface_override_material_count(): look.append(n.get_surface_override_material(i))
		var k := str(look.map(func(x): return x.get_instance_id() if x is Object else x))
		if not groups.has(k): groups[k] = []
		groups[k].append(n)
	var lists := groups.values()
	lists.sort_custom(func(x, y): return x.size() > y.size())
	var kinds := {}
	for l in lists:
		var name: String = str(l[0].name).rstrip("0123456789@_")
		if name == "": name = l[0].mesh.resource_path.get_file() if l[0].mesh.resource_path else "MeshInstance3D"
		if not kinds.has(name): kinds[name] = {"nodes": [], "triangles": 0}
		kinds[name]["nodes"].append_array(l)
		kinds[name]["triangles"] += triangles(l[0].mesh) * l.size()
	var names := kinds.keys()
	names.sort_custom(func(x, y): return kinds[x]["triangles"] > kinds[y]["triangles"])
	var top := names.slice(0, 5)
	names.sort_custom(func(x, y): return kinds[x]["nodes"].size() > kinds[y]["nodes"].size())
	for n in names.slice(0, 3): if not n in top: top.append(n)
	for n in top: await hide_all("object", n, kinds[n]["nodes"], [{"objects": kinds[n]["nodes"].size(), "triangles": kinds[n]["triangles"]}])

	var again := lists.filter(func(l): return l.size() >= 10)
	if again.size():
		var fresh := []
		for l in again.slice(0, 40):
			var mm := MultiMesh.new()
			mm.transform_format = MultiMesh.TRANSFORM_3D
			mm.mesh = l[0].mesh
			mm.instance_count = l.size()
			for i in l.size(): mm.set_instance_transform(i, l[i].global_transform)
			var node := MultiMeshInstance3D.new()
			node.multimesh = mm
			node.cast_shadow = l[0].cast_shadow
			node.layers = l[0].layers
			node.transparency = l[0].transparency
			node.material_override = l[0].material_override if l[0].material_override else l[0].get_surface_override_material(0) if l[0].get_surface_override_material_count() == 1 else null
			node.visible = false
			root.add_child(node)
			fresh.append([node, l, l.map(func(n): return n.layers)])
		var on := func():
			for f in fresh:
				f[0].visible = true
				for n in f[1]: n.layers = 0
		var off := func():
			for f in fresh:
				f[0].visible = false
				for i in f[1].size(): f[1][i].layers = f[2][i]
		await attempt({"id": "multimesh", "kind": "cure", "title": "Draw repeated meshes with one MultiMesh each", "begin": on, "end": off, "what": fresh.slice(0, 6).map(func(f): return {"name": str(f[1][0].name), "objects": f[1].size()})})
		for f in fresh: f[0].queue_free()

	# Heavy meshes without levels of detail
	var plain := []
	for l in lists:
		var m: Mesh = l[0].mesh
		if not m is ArrayMesh and not m is PrimitiveMesh or m.get_blend_shape_count() if m is ArrayMesh else false: continue
		var n := triangles(m)
		if n < 3000 or plain.size() >= 12: continue
		var has := false
		for i in m.get_surface_count(): has = has or RenderingServer.mesh_get_surface(m.get_rid(), i).get("lods", []).size() > 0
		if has: continue
		var im := ImporterMesh.new()
		for i in m.get_surface_count(): im.add_surface(Mesh.PRIMITIVE_TRIANGLES, m.surface_get_arrays(i), [], {}, m.surface_get_material(i))
		im.generate_lods(60, 25, [])
		if im.get_surface_lod_count(0) > 0: plain.append({"nodes": l, "mesh": m, "lod": im.get_mesh(), "triangles": n})
	if plain.size():
		await attempt({"id": "lods", "kind": "cure", "title": "Levels of detail for heavy meshes", "begin": func(): for p in plain: for n in p["nodes"]: n.mesh = p["lod"], "end": func(): for p in plain: for n in p["nodes"]: n.mesh = p["mesh"], "what": plain.map(func(p): return {"name": str(p["nodes"][0].name), "triangles": p["triangles"], "objects": p["nodes"].size(), "file": p["mesh"].resource_path})})

	# Light, shadow and effects
	var lights := all("Light3D").filter(func(l): return l.is_visible_in_tree())
	var casting := lights.filter(func(l): return l.shadow_enabled)
	if casting.size(): await cost("shadows", "Shadows of %d light%s" % [casting.size(), "" if casting.size() == 1 else "s"], func(): for l in casting: l.shadow_enabled = false, func(): for l in casting: l.shadow_enabled = true)
	var small := lights.filter(func(l): return not l is DirectionalLight3D)
	if small.size() > 1: await hide_all("lights", "%d point and spot lights" % small.size(), small)
	for w in all("WorldEnvironment"):
		var e: Environment = w.environment
		if e == null: continue
		for p in ["ssao_enabled", "ssil_enabled", "ssr_enabled", "sdfgi_enabled", "glow_enabled", "fog_enabled", "volumetric_fog_enabled"]:
			if e.get(p): await cost("effect", "Effect: " + p.trim_suffix("_enabled"), func(): e.set(p, false), func(): e.set(p, true))
	for p in [["msaa_3d", 0], ["use_taa", false]]:
		var v = root.get(p[0])
		if v != p[1]: await cost("effect", "Smoothing: " + p[0], func(): root.set(p[0], p[1]), func(): root.set(p[0], v))
	if root.get_camera_3d():
		var s := root.scaling_3d_scale
		await cost("pixels", "Three quarters of the 3D pixels", func(): root.scaling_3d_scale = s * 0.5, func(): root.scaling_3d_scale = s)
	for k in [["GPUParticles3D", "3D particles"], ["CPUParticles3D", "3D particles on the processor"], ["GPUParticles2D", "2D particles"], ["CPUParticles2D", "2D particles on the processor"], ["Light2D", "2D lights"], ["TileMapLayer", "Tile maps"], ["Sprite2D", "Sprites"], ["Control", "User interface"]]:
		var l := all(k[0]).filter(func(n): return n.is_visible_in_tree())
		if k[0] == "Control": l = l.filter(func(n): return not n.get_parent() is Control)
		if l.size(): await hide_all("kind", "%s (%d)" % [k[1], l.size()], l)

	# Scripts: the game runs on and one script at a time rests
	paused = was
	await frames(5)
	base = await frames(12)
	var scripts := {}
	for n in root.find_children("*", "", true, false):
		var s: Script = n.get_script()
		if s and (n.is_processing() or n.is_physics_processing()):
			if not scripts.has(s): scripts[s] = []
			scripts[s].append(n)
	var order := scripts.keys()
	order.sort_custom(func(x, y): return scripts[x].size() > scripts[y].size())
	for s in order.slice(0, 16):
		var state: Array = scripts[s].map(func(n): return [n, n.is_processing(), n.is_physics_processing()])
		var rest := func(): for n in state: if is_instance_valid(n[0]): n[0].set_process(false); n[0].set_physics_process(false)
		var wake := func(): for n in state: if is_instance_valid(n[0]): n[0].set_process(n[1]); n[0].set_physics_process(n[2])
		await cost("script", s.resource_path if s.resource_path else "script inside the scene", rest, wake, [{"objects": state.size()}])
