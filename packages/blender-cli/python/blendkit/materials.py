"""glTF-ready materials: a Principled BSDF from an sRGB hex, image texture nodes in the right
colour space, an ORM wiring Godot reads, backface culling on. Nodes are found by type, never by
their (localisable, renameable) names.
"""

import bpy

SRGB = "sRGB"
DATA = "Non-Color"
# Principled inputs whose images hold colour; every other input's image holds data.
COLOUR_INPUTS = {"Base Color", "Emission Color"}
GLTF_OUTPUT = "glTF Material Output"  # the group name the glTF exporter looks for


def srgb_to_linear(c):
    """One sRGB channel value (0-1) to linear."""
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hexa):
    """An sRGB hex colour ("#b08d57" or "b08d57") as linear (r, g, b)."""
    h = hexa.lstrip("#")
    if len(h) != 6:
        raise ValueError("expected a 6-digit hex colour, got %r" % hexa)
    return tuple(srgb_to_linear(int(h[i : i + 2], 16) / 255.0) for i in (0, 2, 4))


def node(tree, kind):
    """The first node of type kind ("BSDF_PRINCIPLED", "OUTPUT_MATERIAL", ...) in tree, or None."""
    for n in tree.nodes:
        if n.type == kind:
            return n
    return None


def require(tree, kind):
    """node(tree, kind), raising LookupError when tree has no such node."""
    found = node(tree, kind)
    if found is None:
        raise LookupError("%s has no %s node" % (tree.name, kind))
    return found


def output(mat):
    """mat's active material output node (made if missing)."""
    outs = [n for n in mat.node_tree.nodes if n.type == "OUTPUT_MATERIAL"]
    active = [n for n in outs if n.is_active_output]
    if active or outs:
        return (active or outs)[0]
    return mat.node_tree.nodes.new("ShaderNodeOutputMaterial")


def principled_of(mat):
    """The Principled BSDF feeding mat's output surface, or None."""
    if mat is None or mat.node_tree is None:
        return None
    links = output(mat).inputs["Surface"].links
    if links and links[0].from_node.type == "BSDF_PRINCIPLED":
        return links[0].from_node
    return None


def principled(
    name, colour="#808080", metallic=0.0, roughness=0.5, alpha=1.0, culling=True
):
    """A new material: a Principled BSDF of the sRGB hex colour, metallic and roughness, wired to
    the output; backface culling on unless culling is False (double-sided cards)."""
    mat = bpy.data.materials.new(name)
    tree = mat.node_tree
    bsdf = node(tree, "BSDF_PRINCIPLED") or tree.nodes.new("ShaderNodeBsdfPrincipled")
    tree.links.new(bsdf.outputs["BSDF"], output(mat).inputs["Surface"])
    rgb = hex_to_linear(colour)
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha
    mat.diffuse_color = (*rgb, alpha)
    if alpha < 1.0:
        mat.surface_render_method = "BLENDED"
    mat.use_backface_culling = culling
    return mat


def image_node(mat, image, colour):
    """Adds an Image Texture node holding image to mat, the image set to sRGB when colour is True,
    else Non-Color; returns the node."""
    tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = image
    image.colorspace_settings.name = SRGB if colour else DATA
    return tex


def occlusion_output(mat, socket):
    """Wires socket into a glTF Material Output group's Occlusion input in mat (the exporter's
    only way to read ambient occlusion)."""
    # Looked up by name on purpose: the exporter recognises the group by this exact name.
    group = bpy.data.node_groups.get(GLTF_OUTPUT)
    if group is None:
        group = bpy.data.node_groups.new(GLTF_OUTPUT, "ShaderNodeTree")
    if "Occlusion" not in group.interface.items_tree:
        group.interface.new_socket(
            "Occlusion", in_out="INPUT", socket_type="NodeSocketFloat"
        )
    holder = mat.node_tree.nodes.new("ShaderNodeGroup")
    holder.node_tree = group
    mat.node_tree.links.new(socket, holder.inputs["Occlusion"])
    return holder


def textured(
    name,
    base_color=None,
    normal=None,
    orm=None,
    roughness=None,
    metallic=None,
    ao=None,
    emission=None,
    culling=True,
):
    """A glTF-ready material from baked images (any may be None): base colour (sRGB), tangent
    normal map (OpenGL) through a Normal Map node, and ORM (R occlusion, G roughness, B metallic)
    through Separate Color, or separate roughness, metallic and ao images."""
    mat = principled(name, culling=culling)
    tree = mat.node_tree
    bsdf = require(tree, "BSDF_PRINCIPLED")
    if base_color is not None:
        tree.links.new(
            image_node(mat, base_color, True).outputs["Color"],
            bsdf.inputs["Base Color"],
        )
    if normal is not None:
        nmap = tree.nodes.new("ShaderNodeNormalMap")
        nmap.space = "TANGENT"
        tree.links.new(
            image_node(mat, normal, False).outputs["Color"], nmap.inputs["Color"]
        )
        tree.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    if orm is not None:
        split = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(
            image_node(mat, orm, False).outputs["Color"], split.inputs["Color"]
        )
        tree.links.new(split.outputs[1], bsdf.inputs["Roughness"])
        tree.links.new(split.outputs[2], bsdf.inputs["Metallic"])
        occlusion_output(mat, split.outputs[0])
    for image, socket in ((roughness, "Roughness"), (metallic, "Metallic")):
        if image is not None and orm is None:
            tree.links.new(
                image_node(mat, image, False).outputs["Color"], bsdf.inputs[socket]
            )
    if ao is not None and orm is None:
        split = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(
            image_node(mat, ao, False).outputs["Color"], split.inputs["Color"]
        )
        occlusion_output(mat, split.outputs[0])
    if emission is not None:
        tree.links.new(
            image_node(mat, emission, True).outputs["Color"],
            bsdf.inputs["Emission Color"],
        )
        bsdf.inputs["Emission Strength"].default_value = 1.0
    return mat


def image_roles(mat):
    """Each image texture node in mat with the Principled inputs it feeds (through any chain of
    nodes): [(node, {input names})]. A node feeding nothing has an empty set."""
    out = []
    for tex in [n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE"]:
        roles, stack, seen = set(), [tex], set()
        while stack:
            current = stack.pop()
            for socket in current.outputs:
                for link in socket.links:
                    if link.to_node.type == "BSDF_PRINCIPLED":
                        roles.add(link.to_socket.name)
                    elif link.to_node not in seen:
                        seen.add(link.to_node)
                        stack.append(link.to_node)
        out.append((tex, roles))
    return out


def expected_colour_space(roles):
    """The colour space an image feeding roles should have: sRGB for colour, else Non-Color."""
    return SRGB if roles & COLOUR_INPUTS else DATA


def remove_empty_slots(obj):
    """Deletes obj's material slots that hold no material, remapping face indices; returns how
    many went."""
    mesh = obj.data
    keep = [i for i, m in enumerate(mesh.materials) if m is not None]
    gone = len(mesh.materials) - len(keep)
    if not gone:
        return 0
    remap = {old: new for new, old in enumerate(keep)}
    indices = [remap.get(p.material_index, 0) for p in mesh.polygons]
    kept = [mesh.materials[i] for i in keep]
    mesh.materials.clear()
    for mat in kept:
        mesh.materials.append(mat)
    for poly, index in zip(mesh.polygons, indices, strict=True):
        poly.material_index = index
    return gone
