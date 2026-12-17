#!/usr/bin/env python3
"""Build border and label layers from Natural Earth's country and state layers.

Natural Earth's country and state polygons are huge, so outlining them, or finding a
spot inside one for its label, costs every tile that touches them. This writes cheap
stand-ins:

  country_borders  land borders between countries, from ne_10m_admin_0_boundary_lines_land
  state_borders    state and province borders, from ne_10m_admin_1_states_provinces_lines
  country_labels   a point per country at Natural Earth's label position
  state_labels     a point per state or province at Natural Earth's label position

The borders keep only the fields the stylesheet uses.

Requires the GDAL Python bindings (apt install python3-gdal).

Usage: border_layers.py <dir with the Natural Earth 10m_cultural layers> <output dir>
"""

import argparse
import os

from osgeo import gdal, ogr

gdal.UseExceptions()
ogr.UseExceptions()

SHAPEFILE = ogr.GetDriverByName("ESRI Shapefile")


def create(path, name, srs, geometry_type):
    if os.path.exists(path):
        SHAPEFILE.DeleteDataSource(path)
    data_source = SHAPEFILE.CreateDataSource(path)
    return data_source, data_source.CreateLayer(name, srs, geometry_type, ["ENCODING=UTF-8"])


def write_borders(source_path, out_dir, name, fields):
    path = os.path.join(out_dir, name + ".shp")
    if os.path.exists(path):
        SHAPEFILE.DeleteDataSource(path)
    gdal.VectorTranslate(path, source_path, format="ESRI Shapefile", selectFields=fields,
                         layerName=name, layerCreationOptions=["ENCODING=UTF-8"])


def write_label_points(source_path, out_dir, name, x_field, y_field, fields):
    source = ogr.Open(source_path)
    source_layer = source.GetLayer()
    source_layer.SetIgnoredFields(["OGR_GEOMETRY"])
    source_definition = source_layer.GetLayerDefn()

    data_source, layer = create(os.path.join(out_dir, name + ".shp"), name,
                                source_layer.GetSpatialRef(), ogr.wkbPoint)
    for field in fields:
        layer.CreateField(source_definition.GetFieldDefn(source_definition.GetFieldIndex(field)))

    for source_feature in source_layer:
        if source_feature[x_field] is None or source_feature[y_field] is None:
            continue
        point = ogr.Geometry(ogr.wkbPoint)
        point.AddPoint_2D(source_feature[x_field], source_feature[y_field])
        feature = ogr.Feature(layer.GetLayerDefn())
        feature.SetGeometry(point)
        for field in fields:
            feature[field] = source_feature[field]
        layer.CreateFeature(feature)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source_dir", help="Directory containing the Natural Earth 10m_cultural layers")
    parser.add_argument("out_dir", help="Directory to write the new layers to")
    args = parser.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)

    def source(name):
        return os.path.join(args.source_dir, name + ".shp")

    write_borders(source("ne_10m_admin_0_boundary_lines_land"), args.out_dir, "country_borders", ["SCALERANK"])
    write_borders(source("ne_10m_admin_1_states_provinces_lines"), args.out_dir, "state_borders", ["SCALERANK"])
    write_label_points(source("ne_10m_admin_0_countries"), args.out_dir, "country_labels",
                       "LABEL_X", "LABEL_Y", ["NAME", "LABELRANK"])
    write_label_points(source("ne_10m_admin_1_states_provinces"), args.out_dir, "state_labels",
                       "longitude", "latitude", ["name", "labelrank"])


if __name__ == "__main__":
    main()
